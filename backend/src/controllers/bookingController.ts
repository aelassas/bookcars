import mongoose, { HydratedDocument } from 'mongoose'
import escapeStringRegexp from 'escape-string-regexp'
import { Expo, ExpoPushMessage, ExpoPushTicket } from 'expo-server-sdk'
import { Request, Response } from 'express'
import { SendMailOptions } from 'nodemailer'
import path from 'node:path'
import asyncFs from 'node:fs/promises'
import * as bookcarsTypes from ':bookcars-types'
import * as bookcarsHelper from ':bookcars-helper'
import i18n from '../lang/i18n'
import Booking from '../models/Booking'
import User from '../models/User'
import Token from '../models/Token'
import Car from '../models/Car'
import Location from '../models/Location'
import Kyc from '../models/Kyc'
import { parseLocalDate } from '../utils/timezone'
import Notification from '../models/Notification'
import NotificationCounter from '../models/NotificationCounter'
import PushToken from '../models/PushToken'
import AdditionalDriver from '../models/AdditionalDriver'
import * as helper from '../utils/helper'
import * as mailHelper from '../utils/mailHelper'
import * as logger from '../utils/logger'
import { resolveLocationTranslation } from '../utils/locationHelper'
import * as env from '../config/env.config'
import { BookingConflictError, saveBookingWithAvailability, saveBookingsWithAvailability } from '../utils/bookingReservationHelper'
import stripeAPI from '../payment/stripe'
import { BOOKING_RESERVATION_STATUSES } from '../utils/bookingReservationHelper'

const isPakistaniCnic = (value: unknown): value is string => typeof value === 'string' && /^\d{5}-\d{7}-\d$/.test(value)

export const calculatePakistanQuote = async (req: Request, res: Response) => {
  const { carId, from, to, rentalMode, tripScope, options } = req.body || {}
  if (!helper.isValidObjectId(carId)
    || !Object.values(bookcarsTypes.RentalMode).includes(rentalMode)
    || !Object.values(bookcarsTypes.TripScope).includes(tripScope)) {
    res.status(400).json({ message: 'Car, rental mode, and trip scope are required.' })
    return
  }
  const start = new Date(from)
  const end = new Date(to)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    res.status(400).json({ message: 'Provide a valid pickup and return date.' })
    return
  }
  const car = await Car.findById(carId).lean()
  if (!car) {
    res.status(404).json({ message: 'Vehicle not found.' })
    return
  }
  if (rentalMode === bookcarsTypes.RentalMode.SelfDrive && !car.selfDriveAvailable) {
    res.status(409).json({ message: 'This vehicle is not offered for self-drive.' })
    return
  }
  if (rentalMode === bookcarsTypes.RentalMode.WithDriver && !car.withDriverAvailable) {
    res.status(409).json({ message: 'This vehicle is not offered with a driver.' })
    return
  }
  if (tripScope === bookcarsTypes.TripScope.NorthernTour
    && car.terrainCapability !== bookcarsTypes.TerrainCapability.NorthernMountains) {
    res.status(409).json({ message: 'This vehicle is not approved for northern mountain routes.' })
    return
  }
  const days = Math.max(1, bookcarsHelper.days(start, end))
  const supplier = await User.findById(car.supplier).select('priceChangeRate')
  const changeRate = supplier?.priceChangeRate || 0
  const baseRentPKR = Number((bookcarsHelper.calculateTotalPrice(car as unknown as bookcarsTypes.Car, start, end, changeRate, options) || 0).toFixed(0))
  const driverAllowancePKR = rentalMode === bookcarsTypes.RentalMode.WithDriver ? (car.driverDailyAllowancePkr || 2500) * days : 0
  const outOfCitySurchargePKR = tripScope === bookcarsTypes.TripScope.IntraCity ? 0 : (car.outOfCitySurchargePkr || 1500)
  const securityDepositPKR = car.securityDepositPkr ?? car.deposit ?? 0
  const totalPayablePKR = baseRentPKR + driverAllowancePKR + outOfCitySurchargePKR + securityDepositPKR
  res.json({
    currency: 'PKR',
    days,
    rentalMode,
    tripScope,
    baseRentPKR,
    driverAllowancePKR,
    outOfCitySurchargePKR,
    securityDepositPKR,
    totalPayablePKR,
    terrainCapability: car.terrainCapability || bookcarsTypes.TerrainCapability.HighwayIntercity,
  })
}

export const updateHandoverChecklist = async (req: Request, res: Response) => {
  const bookingId = String(req.params.id || '')
  const { fuelLevel, odometerStart, spareTirePresent, exteriorNotes } = req.body || {}
  if (!helper.isValidObjectId(bookingId)
    || typeof fuelLevel !== 'string' || !fuelLevel.trim() || fuelLevel.length > 40
    || !Number.isFinite(Number(odometerStart)) || Number(odometerStart) < 0
    || typeof spareTirePresent !== 'boolean'
    || typeof exteriorNotes !== 'string' || exteriorNotes.length > 1500) {
    res.status(400).json({ message: 'Provide fuel level, valid odometer, spare tire status, and notes (up to 1500 characters).' })
    return
  }
  const booking = await Booking.findById(bookingId)
  if (!booking) {
    res.sendStatus(404)
    return
  }
  if (req.user?.type === bookcarsTypes.UserType.Supplier && !booking.supplier.equals(req.user._id)) {
    res.sendStatus(403)
    return
  }
  booking.handoverChecklist = {
    fuelLevel: fuelLevel.trim(),
    odometerStart: Number(odometerStart),
    spareTirePresent,
    exteriorNotes: exteriorNotes.trim(),
    completedAt: new Date(),
    verifiedBySupplier: req.user?.type === bookcarsTypes.UserType.Supplier,
  }
  await booking.save()
  res.json({ handoverChecklist: booking.handoverChecklist })
}

/**
 * In-process per-car async mutex.
 * Serialises concurrent checkout requests for the same car so that
 * the overlap-check and booking.save() are atomic from the application's
 * perspective. This is sufficient for a single-process Node server and
 * for the standalone (non-replica-set) MongoDB used in development and
 * tests. In a multi-process deployment a distributed lock (e.g. Redis
 * SET NX) would be required in addition.
 */
const carLocks = new Map<string, Promise<void>>()

async function withCarLock<T>(carId: string, fn: () => Promise<T>): Promise<T> {
  // Wait for any outstanding operation on this car to finish
  const previous = carLocks.get(carId) ?? Promise.resolve()

  let resolve!: () => void
  const current = new Promise<void>((res) => {
    resolve = res
  })

  // Store reference to the chained promise tail
  const tail = previous.then(() => current)
  carLocks.set(carId, tail)

  await previous
  try {
    return await fn()
  } finally {
    resolve()
    // Clean up map entry if no newer request replaced this tail
    if (carLocks.get(carId) === tail) {
      carLocks.delete(carId)
    }
  }
}

/**
 * Create a Booking.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const create = async (req: Request, res: Response) => {
  try {
    const { body }: { body: bookcarsTypes.UpsertBookingPayload } = req
    if (!body?.booking || typeof body.booking !== 'object') {
      res.status(400).send(i18n.t('ERROR') + 'Booking missing')
      return
    }

    const sessionUserId = req.user?._id
    const sessionUser = sessionUserId ? await User.findById(sessionUserId) : null
    if (!sessionUser || (sessionUser.type !== bookcarsTypes.UserType.Admin && sessionUser.type !== bookcarsTypes.UserType.Supplier)) {
      logger.error(`[booking.create] Unauthorized attempt to create booking by user ${sessionUserId}`)
      res.status(403).send('Forbidden: You cannot create a booking')
      return
    }

    const carId = typeof body.booking.car === 'string' ? body.booking.car : String(body.booking.car || '')
    if (!helper.isValidObjectId(carId)) {
      res.status(400).send(i18n.t('ERROR') + 'Invalid car')
      return
    }

    const car = await Car.findById(carId)
    if (!car) {
      res.status(400).send(i18n.t('ERROR') + 'Car not found')
      return
    }

    if (sessionUser.type === bookcarsTypes.UserType.Supplier) {
      if (car.supplier?.toString() !== sessionUser._id.toString()) {
        logger.error(`[booking.create] Unauthorized attempt by supplier ${sessionUserId} to book car ${car._id} owned by ${car.supplier}`)
        res.status(403).send('Forbidden: You cannot create a booking for another supplier\'s car')
        return
      }
      body.booking.supplier = sessionUser._id.toString()
    } else if (body.booking.supplier && body.booking.supplier.toString() !== car.supplier?.toString()) {
      res.status(400).send(i18n.t('ERROR') + 'Invalid supplier')
      return
    }

    if (body.booking.additionalDriver) {
      const additionalDriver = new AdditionalDriver(body.additionalDriver)
      await additionalDriver.save()
      body.booking._additionalDriver = additionalDriver._id.toString()
    }

    const booking = new Booking(body.booking)

    await saveBookingWithAvailability(booking)
    res.json(booking)
  } catch (err) {
    logger.error(`[booking.create] ${i18n.t('ERROR')} ${JSON.stringify(req.body)}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Notify a supplier or admin.
 *
 * @async
 * @param {env.User} driver
 * @param {string} bookingId
 * @param {env.User} user
 * @param {boolean} notificationMessage
 * @returns {void}
 */
export const notify = async (driver: env.User, bookingId: string, user: env.User, notificationMessage: string) => {
  i18n.locale = user.language

  // notification
  const message = `${driver.fullName} ${notificationMessage} ${bookingId}.`
  const notification = new Notification({
    user: user._id,
    message,
    booking: bookingId,
  })

  await notification.save()
  let counter = await NotificationCounter.findOne({ user: user._id })
  if (counter && typeof counter.count !== 'undefined') {
    counter.count += 1
    await counter.save()
  } else {
    counter = new NotificationCounter({ user: user._id, count: 1 })
    await counter.save()
  }

  // mail
  if (user.enableEmailNotifications && !(process.env.NODE_ENV === 'development' && env.FYP_DEMO_MODE)) {
    const mailOptions: SendMailOptions = {
      from: env.SMTP_FROM,
      to: user.email,
      subject: message,
      html: `<p>
    ${i18n.t('HELLO')}${user.fullName},<br><br>
    ${message}<br><br>
    ${helper.joinURL(env.ADMIN_HOST, `update-booking?b=${bookingId}`)}<br><br>
    ${i18n.t('REGARDS')}<br>
    </p>`,
    }

    await mailHelper.sendMail(mailOptions)
  }
}

/**
 * Send checkout confirmation email to driver.
 *
 * @async
 * @param {env.User} user
 * @param {env.Booking} booking
 * @param {boolean} payLater
 * @returns {unknown}
 */
export const confirm = async (user: env.User, supplier: env.User, booking: env.Booking, payLater: boolean) => {
  const { language } = user
  const locales: Record<string, string> = { fr: 'fr-FR', de: 'de-DE', es: 'es-ES', pt: 'pt-PT', it: 'it-IT', zh: 'zh-CN', ja: 'ja-JP' }
  const locale = locales[language] || 'en-US'
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    month: 'long',
    year: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    timeZone: env.TIMEZONE,
  }
  const from = booking.from.toLocaleString(locale, options)
  const to = booking.to.toLocaleString(locale, options)
  const car = await Car.findById(booking.car).populate<{ supplier: env.User }>('supplier')
  if (!car) {
    logger.info(`Car ${booking.car} not found`)
    return false
  }
  const pickupLocation = await Location.findById(booking.pickupLocation).populate<{ values: env.LocationValue[] }>('values')
  if (!pickupLocation) {
    logger.info(`Pick-up location ${booking.pickupLocation} not found`)
    return false
  }

  const pickupLocationName = resolveLocationTranslation(pickupLocation.values, language)
  const dropOffLocation = await Location.findById(booking.dropOffLocation).populate<{ values: env.LocationValue[] }>('values')
  if (!dropOffLocation) {
    logger.info(`Drop-off location ${booking.pickupLocation} not found`)
    return false
  }
  const dropOffLocationName = resolveLocationTranslation(dropOffLocation.values, language)

  let contractFile: string | null = null
  if (supplier.contracts && supplier.contracts.length > 0) {
    contractFile = supplier.contracts.find((c) => c.language === user.language)?.file || null
    if (!contractFile) {
      contractFile = supplier.contracts.find((c) => c.language === 'en')?.file || null
    }
  }

  const mailOptions: SendMailOptions = {
    from: env.SMTP_FROM,
    to: user.email,
    subject: `${i18n.t('BOOKING_CONFIRMED_SUBJECT_PART1')} ${booking._id} ${i18n.t('BOOKING_CONFIRMED_SUBJECT_PART2')}`,
    html:
      `<p>
        ${i18n.t('HELLO')}${user.fullName},<br><br>
        ${!payLater ? `${i18n.t('BOOKING_CONFIRMED_PART1')} ${booking._id} ${i18n.t('BOOKING_CONFIRMED_PART2')}`
        + '<br><br>' : ''}
        ${i18n.t('BOOKING_CONFIRMED_PART3')}${car.supplier.fullName}${i18n.t('BOOKING_CONFIRMED_PART4')}${pickupLocationName}${i18n.t('BOOKING_CONFIRMED_PART5')}`
      + `${from} ${i18n.t('BOOKING_CONFIRMED_PART6')}`
      + `${car.name}${i18n.t('BOOKING_CONFIRMED_PART7')}`
      + `<br><br>${i18n.t('BOOKING_CONFIRMED_PART8')}<br><br>`
      + `${i18n.t('BOOKING_CONFIRMED_PART9')}${car.supplier.fullName}${i18n.t('BOOKING_CONFIRMED_PART10')}${dropOffLocationName}${i18n.t('BOOKING_CONFIRMED_PART11')}`
      + `${to} ${i18n.t('BOOKING_CONFIRMED_PART12')}`
      + `<br><br>${i18n.t('BOOKING_CONFIRMED_PART13')}<br><br>${i18n.t('BOOKING_CONFIRMED_PART14')}${env.FRONTEND_HOST}<br><br>
        ${i18n.t('REGARDS')}<br>
        </p>`,
  }

  if (contractFile) {
    const file = path.join(env.CDN_CONTRACTS, contractFile)
    if (await helper.pathExists(file)) {
      mailOptions.attachments = [{ path: file }]
    }
  }

  if (process.env.NODE_ENV === 'development' && env.FYP_DEMO_MODE) {
    logger.info(`[FYP demo] Booking confirmation email not sent for ${booking._id}; use in-app booking status.`)
  } else {
    await mailHelper.sendMail(mailOptions)
  }

  return true
}

/**
 * Safely cancel a Stripe PaymentIntent if it is in a cancellable status.
 *
 * @param {string} paymentIntentId - The ID of the PaymentIntent to cancel.
 */
const cancelPaymentIntentSafely = async (paymentIntentId: string) => {
  try {
    const paymentIntent = await stripeAPI.paymentIntents.retrieve(paymentIntentId)
    const cancellableStatuses = [
      'requires_payment_method',
      'requires_capture',
      'requires_reauthorization',
      'requires_confirmation',
      'requires_action',
      'expired',
      'processing',
    ]

    if (cancellableStatuses.includes(paymentIntent.status)) {
      await stripeAPI.paymentIntents.cancel(paymentIntentId)
    }
  } catch (err) {
    logger.error(`[cancelPaymentIntentSafely] Failed to cancel PaymentIntent ${paymentIntentId}`, err)
  }
}

/**
 * Complete checkout process and create Booking.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const checkout = async (req: Request, res: Response) => {
  let checkoutPaymentIntentId: string | undefined
  try {
    const { body }: { body: bookcarsTypes.CheckoutPayload } = req

    checkoutPaymentIntentId = body.paymentIntentId
    const bookingInput = body.booking
    if (!bookingInput) {
      throw new Error('Booking missing')
    }

    if (checkoutPaymentIntentId) {
      const existingBooking = await Booking.findOne({ paymentIntentId: checkoutPaymentIntentId })
      if (existingBooking) {
        res.status(200).send({ bookingId: existingBooking._id.toString() })
        return
      }
    }

    // Verify car existence
    if (typeof bookingInput.car !== 'string' || !helper.isValidObjectId(bookingInput.car)) {
      res.status(400).send('Invalid car')
      return
    }
    const carObj = await Car.findById(bookingInput.car).lean()
    if (!carObj) {
      res.status(400).send('Car not found')
      return
    }
    if (!carObj.available || carObj.listingStatus !== bookcarsTypes.ListingStatus.Approved) {
      res.status(409).json({ message: 'This vehicle is not approved for booking.' })
      return
    }

    const fromValue: unknown = bookingInput.from
    const toValue: unknown = bookingInput.to
    const fromDate = typeof fromValue === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(fromValue)
      ? parseLocalDate(fromValue)
      : typeof fromValue === 'string' || fromValue instanceof Date ? new Date(fromValue) : new Date(NaN)
    const toDate = typeof toValue === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(toValue)
      ? parseLocalDate(toValue)
      : typeof toValue === 'string' || toValue instanceof Date ? new Date(toValue) : new Date(NaN)

    if (
      Number.isNaN(fromDate.getTime())
      || Number.isNaN(toDate.getTime())
      || toDate <= fromDate
    ) {
      res.status(400).send('Invalid booking dates')
      return
    }

    if (body.payLater !== undefined && typeof body.payLater !== 'boolean') {
      res.status(400).send('Invalid payment option')
      return
    }

    const [supplier, locations] = await Promise.all([
      User.findById(carObj.supplier),
      Location.find({ _id: { $in: carObj.locations } }),
    ])
    if (!supplier || supplier.type !== bookcarsTypes.UserType.Supplier || supplier.blacklisted || !locations || locations.length === 0) {
      res.status(400).send('Invalid car relationships')
      return
    }

    if (body.payLater && !supplier.payLater) {
      res.status(400).send('Pay-later checkout is unavailable')
      return
    }

    // Pick-up and drop-off locations must exist before the booking is saved
    const { pickupLocation, dropOffLocation } = bookingInput
    if (
      typeof pickupLocation !== 'string' || !helper.isValidObjectId(pickupLocation)
      || typeof dropOffLocation !== 'string' || !helper.isValidObjectId(dropOffLocation)
      || !(await Location.exists({ _id: pickupLocation }))
      || !(await Location.exists({ _id: dropOffLocation }))
    ) {
      res.status(400).send('Invalid pick-up or drop-off location')
      return
    }

    // Recalculate the base rental price on the server so submitted totals cannot
    // be trusted. Add the selected Pakistan rental-mode and trip-scope charges below.
    const baseRentPKR = Number((bookcarsHelper.calculateTotalPrice(
      carObj as unknown as bookcarsTypes.Car,
      fromDate,
      toDate,
      supplier.priceChangeRate || 0,
      {
        cancellation: bookingInput.cancellation,
        amendments: bookingInput.amendments,
        theftProtection: bookingInput.theftProtection,
        collisionDamageWaiver: bookingInput.collisionDamageWaiver,
        fullInsurance: bookingInput.fullInsurance,
        additionalDriver: bookingInput.additionalDriver,
      }
    ) || 0).toFixed(0))
    const rentalDays = Math.max(1, bookcarsHelper.days(fromDate, toDate))
    const driverAllowancePKR = rentalMode === bookcarsTypes.RentalMode.WithDriver ? (carObj.driverDailyAllowancePkr || 2500) * rentalDays : 0
    const outOfCitySurchargePKR = tripScope === bookcarsTypes.TripScope.IntraCity ? 0 : (carObj.outOfCitySurchargePkr || 1500)
    const expectedBasePrice = baseRentPKR + driverAllowancePKR + outOfCitySurchargePKR
    const expectedBasePriceInBaseCurrency = await bookcarsHelper.convertPrice(expectedBasePrice, env.BASE_CURRENCY, env.BASE_CURRENCY)
    if (!Number.isFinite(expectedBasePriceInBaseCurrency) || expectedBasePriceInBaseCurrency < 0) {
      res.status(400).send('Invalid booking price')
      return
    }

    // Create and validate user (either logged-in or guest)
    let user: HydratedDocument<env.User> | null = null
    let guestUser: InstanceType<typeof User> | undefined
    const driver = body.driver
    if (req.user) {
      if (req.user.type !== bookcarsTypes.UserType.User) {
        res.status(403).send({ message: 'Only drivers can checkout!' })
        return
      }
      user = await User.findById(req.user._id)
      if (!user || user.blacklisted) {
        res.status(401).send({ message: 'Unauthorized!' })
        return
      }
    } else {
      if (!driver || !driver.fullName?.trim() || !driver.email?.trim()) {
        res.status(400).send('Guest driver details are required')
        return
      }

      const email = driver.email.trim().toLowerCase()
      if (await User.findOne({ email })) {
        if (checkoutPaymentIntentId) {
          try {
            await cancelPaymentIntentSafely(checkoutPaymentIntentId)
          } catch (cancelErr) {
            logger.error('Failed to cancel payment intent on duplicate email', cancelErr)
          }
        }
        res.status(400).send('An account already exists for this email')
        return
      }

      const language = driver.language || env.DEFAULT_LANGUAGE
      if (!env.LANGUAGES.includes(language.toLowerCase())) {
        res.status(400).send('Invalid driver language')
        return
      }

      let parsedBirthDate: Date | undefined
      if (driver.birthDate) {
        parsedBirthDate = new Date(driver.birthDate)
        if (Number.isNaN(parsedBirthDate.getTime())) {
          res.status(400).send('Invalid driver birth date')
          return
        }
        const minimumBirthDate = new Date()
        minimumBirthDate.setFullYear(minimumBirthDate.getFullYear() - carObj.minimumAge)
        if (parsedBirthDate > minimumBirthDate) {
          res.status(400).send('Driver does not meet the minimum age requirement')
          return
        }
      }

      guestUser = new User({
        fullName: driver.fullName.trim(),
        email,
        phone: driver.phone,
        birthDate: parsedBirthDate,
        language: language.toLowerCase(),
        cnicNumber: driver.cnicNumber,
        drivingLicenseNumber: driver.drivingLicenseNumber,
        kycStatus: driver.cnicNumber ? bookcarsTypes.KycStatus.Pending : bookcarsTypes.KycStatus.Unverified,
        type: bookcarsTypes.UserType.User,
        verified: false,
        blacklisted: false,
        license: null
      })
      await guestUser.validate()
    }

    if (typeof bookingInput !== 'object') {
      res.status(400).send('Invalid booking data')
      return
    }

    if (bookingInput.supplier?.toString() !== carObj.supplier.toString()) {
      res.status(400).send('Invalid supplier')
      return
    }

    if (req.user) {
      if (helper.isValidObjectId(bookingInput.driver as string)) {
        const bookingDriver = await User.findById(bookingInput.driver)
        if (req.user._id.toString() !== bookingDriver?._id?.toString()) {
          res.status(400).send('Booking driver does not match authenticated user')
          return
        }
      } else {
        res.status(400).send('Booking driver does not match authenticated user')
        return
      }
    }

    if (bookingInput.rentalMode !== undefined && !Object.values(bookcarsTypes.RentalMode).includes(bookingInput.rentalMode)) {
      res.status(400).json({ message: 'Invalid rental mode.' })
      return
    }
    const bookingData: bookcarsTypes.Booking = {
      car: carObj._id.toString(),
      pickupLocation: bookingInput.pickupLocation,
      dropOffLocation: bookingInput.dropOffLocation,
      from: fromDate,
      to: toDate,
      status: bookcarsTypes.BookingStatus.Pending,
      cancellation: bookingInput.cancellation,
      amendments: bookingInput.amendments,
      theftProtection: bookingInput.theftProtection,
      collisionDamageWaiver: bookingInput.collisionDamageWaiver,
      fullInsurance: bookingInput.fullInsurance,
      additionalDriver: bookingInput.additionalDriver,
      isDeposit: !body.payLater && bookingInput.isDeposit === true,
      isPayedInFull: !body.payLater && bookingInput.isPayedInFull === true,
      _id: undefined,
      lifecycleStatus: 'PENDING_PAYMENT',
      paymentState: 'PENDING_PAYMENT',
      paymentStatus: bookcarsTypes.RentalPaymentStatus.PendingPayment,
      transactionRef: undefined,
      demoPaymentAttempts: [],
      handoverChecklist: undefined,
      cancelRequest: false,
      paymentVerificationStatus: undefined,
      supplier: carObj.supplier.toString(),
      driver: (req.user ? user!._id.toString() : undefined) as any,
      rentalMode: bookingInput.rentalMode || bookcarsTypes.RentalMode.WithDriver,
      tripScope: bookingInput.tripScope || bookcarsTypes.TripScope.IntraCity,
    }

    let paymentIntentCustomerId: string | undefined

    if (body.payLater && ['jazzCash', 'easypaisa'].includes(body.paymentMethod || '')) {
      const paymentReference = typeof body.paymentReference === 'string' ? body.paymentReference.trim() : ''
      if (!paymentReference) {
        res.status(400).send('Payment transaction reference is required')
        return
      }
      bookingData.status = bookcarsTypes.BookingStatus.Pending
      bookingData.sessionId = body.sessionId
      bookingData.paymentMethod = body.paymentMethod as unknown as bookcarsTypes.RentalPaymentMethod
      bookingData.paymentReference = paymentReference
      bookingData.paymentProof = typeof body.paymentProof === 'string' ? body.paymentProof.trim() : undefined
      bookingData.paymentVerificationStatus = 'pending'
    } else if (body.payLater) {
      // Server explicitly decides payment status for payLater
      bookingData.status = bookcarsTypes.BookingStatus.Pending
      bookingData.sessionId = body.sessionId
    } else {
      const { payPal, paymentIntentId, sessionId } = body

      if (typeof payPal !== 'undefined' && typeof payPal !== 'boolean') {
        res.status(400).send('Invalid payment provider')
        return
      }

      if (!payPal && !paymentIntentId && !sessionId) {
        res.status(400).send('paymentIntentId and sessionId not found')
        return
      }

      if (!payPal) {
        bookingData.customerId = body.customerId
      }

      if (paymentIntentId) {
        const paymentIntent = await stripeAPI.paymentIntents.retrieve(paymentIntentId)

        // With manual capture, the status after PaymentSheet present is 'requires_capture'
        if (paymentIntent.status !== 'requires_capture' && paymentIntent.status !== 'succeeded') {
          const message = `Payment failed: ${paymentIntent.status}`
          logger.error(message, body)
          res.status(400).send(message)
          return
        }

        // Validate currency and amount
        const expectedAmount = helper.getPaymentAmount(
          expectedBasePriceInBaseCurrency,
          carObj.securityDepositPkr ?? carObj.deposit,
          0,
          bookingData.isDeposit,
          bookingData.isPayedInFull,
        )
        const expectedAmountCents = helper.toCents(expectedAmount)
        if (paymentIntent.currency.toLowerCase() !== env.BASE_CURRENCY.toLowerCase()) {
          const message = `Payment currency mismatch: expected ${env.BASE_CURRENCY}, got ${paymentIntent.currency}`
          logger.error(message, body)
          res.status(400).send(message)
          return
        }

        if (paymentIntent.amount !== expectedAmountCents) {
          const message = `Payment amount mismatch: expected ${expectedAmountCents}, got ${paymentIntent.amount}`
          logger.error(message, body)
          res.status(400).send(message)
          return
        }

        paymentIntentCustomerId = typeof paymentIntent.customer === 'string'
          ? paymentIntent.customer
          : paymentIntent.customer?.id
        if (body.customerId && body.customerId !== paymentIntentCustomerId) {
          res.status(400).send('Payment customer mismatch')
          return
        }

        bookingData.paymentIntentId = paymentIntentId
        let status = bookcarsTypes.BookingStatus.Paid
        if (bookingData.isDeposit) {
          status = bookcarsTypes.BookingStatus.Deposit
        } else if (bookingData.isPayedInFull) {
          status = bookcarsTypes.BookingStatus.PaidInFull
        }
        bookingData.status = status
      } else {
        //
        // Bookings created from checkout with Stripe are temporary
        // and are automatically deleted if the payment checkout session expires.
        //
        const expireAt = new Date()
        expireAt.setSeconds(expireAt.getSeconds() + env.BOOKING_EXPIRE_AT)

        bookingData.sessionId = body.sessionId
        bookingData.status = bookcarsTypes.BookingStatus.Void
        bookingData.expireAt = expireAt
      }
    }

    //
    // Non verified and active users created from checkout with Stripe are temporary
    // and are automatically deleted if the payment checkout session expires.
    //
    if (guestUser) {
      const expireAt = new Date()
      expireAt.setSeconds(expireAt.getSeconds() + env.USER_EXPIRE_AT)
      guestUser.expireAt = expireAt

      const license = driver?.license

      // create license
      if (license) {
        const safeLicense = path.basename(license)
        const tempLicensePath = path.resolve(env.CDN_TEMP_LICENSES, safeLicense)
        const filename = `${guestUser._id.toString()}${path.extname(safeLicense)}`
        const destPath = path.resolve(env.CDN_LICENSES, filename)

        // security check: restrict allowed extensions
        const ext = path.extname(safeLicense)
        if (!env.allowedLicenseExtensions.includes(ext.toLowerCase())) {
          throw new Error('Invalid license file type')
        }

        if (!destPath.startsWith(path.resolve(env.CDN_LICENSES) + path.sep)) {
          throw new Error('Invalid destination path for license')
        }

        await asyncFs.rename(tempLicensePath, destPath)
        guestUser.license = filename
      }

      await guestUser.save()
      user = guestUser
    }

    if (!user) {
      throw new Error('Driver not found')
    }

    if (req.user && (body.cnicNumber !== undefined || body.drivingLicenseNumber !== undefined)) {
      if (body.cnicNumber !== undefined) {
        if (body.cnicNumber !== user.cnicNumber) {
          user.cnicNumber = body.cnicNumber || undefined
          user.kycStatus = body.cnicNumber ? bookcarsTypes.KycStatus.Pending : bookcarsTypes.KycStatus.Unverified
        }
      }
      if (body.drivingLicenseNumber !== undefined) {
user.drivingLicenseNumber = body.drivingLicenseNumber || undefined
}
      await user.save()
    }

    if (!isPakistaniCnic(user.cnicNumber)) {
      res.status(403).json({ message: 'Add a valid CNIC in your profile before requesting a booking.' })
      return
    }
    if (bookingData.rentalMode === bookcarsTypes.RentalMode.SelfDrive
      && (user.kycStatus !== bookcarsTypes.KycStatus.Verified || !user.drivingLicenseNumber?.trim())) {
      res.status(403).json({ message: 'Self-drive bookings require an admin-verified CNIC and a driving license number. Complete KYC in your profile.' })
      return
    }
    if (bookingData.rentalMode === bookcarsTypes.RentalMode.SelfDrive && !carObj.selfDriveAvailable) {
      res.status(409).json({ message: 'This vehicle is not offered for self-drive.' })
      return
    }
    if (bookingData.rentalMode === bookcarsTypes.RentalMode.WithDriver && !carObj.withDriverAvailable) {
      res.status(409).json({ message: 'This vehicle is not offered with a driver.' })
      return
    }

    bookingData.driver = user._id.toString()

    if (supplier.licenseRequired && !user!.license) {
      res.status(400).send("Driver's license required")
      return
    }
    if (supplier.licenseRequired && !(await helper.pathExists(path.join(env.CDN_LICENSES, user!.license!)))) {
      res.status(400).send("Driver's license file not found")
      return
    }

    if (env.KYC_REQUIRED) {
      const kyc = await Kyc.findOne({ user: user._id, status: 'approved' }).select('_id').lean()
      if (!kyc) {
        res.status(403).send('Approved CNIC/KYC verification is required before checkout')
        return
      }
    }

    // Revalidate date availability (TOCTOU guard)
    // Only enforced when blockOnPay is true (exclusive availability required).
    if (carObj.blockOnPay) {
      const conflictingBooking = await Booking.exists({
        car: carObj._id,
        from: { $lt: toDate },
        to: { $gt: fromDate },
        status: { $in: BOOKING_RESERVATION_STATUSES },
      })
      if (conflictingBooking) {
        if (guestUser) {
          await guestUser.deleteOne()
        }
        res.status(409).send('Car is no longer available for these dates')
        return
      }
    }

    const { language } = user
    i18n.locale = language

    // additionalDriver
    if (bookingData.additionalDriver && body.additionalDriver) {
      const additionalDriver = new AdditionalDriver(body.additionalDriver)
      await additionalDriver.save()
      bookingData._additionalDriver = additionalDriver._id.toString()
    }

    const securityDepositPkr = carObj.securityDepositPkr ?? carObj.deposit ?? 0
    bookingData.price = expectedBasePriceInBaseCurrency + securityDepositPkr
    bookingData.priceBreakdown = {
      baseRentPkr: baseRentPKR,
      driverAllowancePkr: driverAllowancePKR,
      outOfCitySurchargePkr: outOfCitySurchargePKR,
      securityDepositPkr,
      totalPayablePkr: expectedBasePriceInBaseCurrency + securityDepositPkr,
    }
    const booking = new Booking(bookingData)

    // Save the booking inside the per-car lock when exclusive
    // availability is required, so the conflict check + save are
    // effectively atomic in a single-process Node deployment.
    if (carObj.blockOnPay) {
      await withCarLock(carObj._id.toString(), async () => {
        // Re-check inside the lock to close the race window
        const conflict = await Booking.exists({
          car: carObj._id,
          from: { $lt: toDate },
          to: { $gt: fromDate },
          status: { $in: BOOKING_RESERVATION_STATUSES },
        })
        if (conflict) {
          const conflictErr = new Error('CONFLICT') as Error & { code: string }
          conflictErr.code = 'CONFLICT'
          throw conflictErr
        }
        await saveBookingWithAvailability(booking)
      }).catch(async (err: Error & { code?: string }) => {
        if (err.code === 'CONFLICT') {
          if (guestUser) {
            await Token.deleteMany({ user: guestUser._id })
            await guestUser.deleteOne()
          }
          res.status(409).send('Car is no longer available for these dates')
          return
        }
        throw err
      })
      // If a 409 was already sent, stop here
      if (res.headersSent) {
        return
      }
    } else {
      await saveBookingWithAvailability(booking)
    }

    const status = body.payLater
      ? bookcarsTypes.BookingStatus.Pending
      : body.paymentIntentId
        ? bookcarsTypes.BookingStatus.Paid
        : bookcarsTypes.BookingStatus.Void
    if (guestUser && (status === bookcarsTypes.BookingStatus.Paid || body.payLater)) {
      try {
        guestUser.expireAt = undefined
        await guestUser.save()
      } catch (guestErr) {
        logger.error(`[booking.checkout] Booking ${booking._id.toString()} saved, but clearing the guest account expiry failed`, guestErr)
      }
    }

    // CAPTURE FUNDS once the booking is successfully persisted,
    // before the emails and notifications below, so that a booking saved
    // as paid is not left with an uncaptured payment if one of them fails
    const { paymentIntentId } = body
    if (paymentIntentId) {
      try {
        const paymentIntent = await stripeAPI.paymentIntents.retrieve(paymentIntentId)
        if (paymentIntent.status === 'requires_capture') {
          await stripeAPI.paymentIntents.capture(paymentIntentId)
        }
      } catch (captureError) {
        logger.error(`[booking.checkout] Failed to capture PaymentIntent ${paymentIntentId}`, captureError)
        res.status(500).send('Booking saved, but payment capture failed. Please contact support.')
        return
      }
    }

    // The booking is saved (and its payment captured): a failing email or
    // notification is logged and does not turn the checkout into an error
    try {
      if (guestUser) {
        const token = new Token({ user: user._id, token: helper.generateToken() })
        await token.save()

        const mailOptions: SendMailOptions = {
          from: env.SMTP_FROM,
          to: user.email,
          subject: i18n.t('ACCOUNT_ACTIVATION_SUBJECT'),
          html: `<p>
            ${i18n.t('HELLO')}${user.fullName},<br><br>
            ${i18n.t('ACCOUNT_ACTIVATION_LINK')}<br><br>
            ${helper.joinURL(env.FRONTEND_HOST, 'activate')}/?u=${encodeURIComponent(user._id.toString())}&e=${encodeURIComponent(user.email)}&t=${encodeURIComponent(token.token)}<br><br>
            ${i18n.t('REGARDS')}<br>
            </p>`,
        }
        await mailHelper.sendMail(mailOptions)
      } else if (paymentIntentCustomerId) {
        user.customerId = paymentIntentCustomerId
        await user.save()
      }

      // A payment intent booking is saved as Paid, Deposit or PaidInFull
      // depending on the payment option: all three are paid bookings
      const paidWithPaymentIntent = !!body.paymentIntentId && !!body.customerId && [
        bookcarsTypes.BookingStatus.Paid,
        bookcarsTypes.BookingStatus.Deposit,
        bookcarsTypes.BookingStatus.PaidInFull,
      ].includes(booking.status)

      if (paidWithPaymentIntent) {
        const car = await Car.findById(booking.car)
        if (!car) {
          throw new Error(`Car ${booking.car} not found`)
        }
        car.trips += 1
        await car.save()
      }

      if (body.payLater || paidWithPaymentIntent) {
        // Mark car as fully booked
        // if (env.MARK_CAR_AS_FULLY_BOOKED_ON_CHECKOUT) {
        //   await Car.updateOne({ _id: booking.car }, { fullyBooked: false })
        // }

        // Send confirmation email to customer
        if (!(await confirm(user, supplier, booking, body.payLater))) {
          logger.error(`[booking.checkout] Confirmation email not sent for booking ${booking._id.toString()}`)
        }

        // Notify supplier
        i18n.locale = supplier.language
        let message = body.payLater ? i18n.t('BOOKING_PAY_LATER_NOTIFICATION') : i18n.t('BOOKING_PAID_NOTIFICATION')
        await notify(user, booking._id.toString(), supplier, message)

        // Notify admin
        const admin = !!env.ADMIN_EMAIL && (await User.findOne({ email: env.ADMIN_EMAIL, type: bookcarsTypes.UserType.Admin }))
        if (admin) {
          i18n.locale = admin.language
          message = body.payLater ? i18n.t('BOOKING_PAY_LATER_NOTIFICATION') : i18n.t('BOOKING_PAID_NOTIFICATION')
          await notify(user, booking._id.toString(), admin, message)
        }
      }
    } catch (notifyErr) {
      logger.error(`[booking.checkout] Booking ${booking._id.toString()} saved, but sending emails or notifications failed`, notifyErr)
    }

    res.status(200).send({ bookingId: booking._id.toString() })
  } catch (err) {
    if (checkoutPaymentIntentId && err instanceof mongoose.mongo.MongoServerError && (err as mongoose.mongo.MongoServerError).code === 11000) {
      res.status(400).send(`PaymentIntent ${checkoutPaymentIntentId} has already been used`)
      return
    }

    if (err instanceof BookingConflictError) {
      if (checkoutPaymentIntentId) {
        try {
          const existingBooking = await Booking.findOne({ paymentIntentId: checkoutPaymentIntentId })
          if (existingBooking) {
            res.status(200).send({ bookingId: existingBooking._id.toString() })
            return
          }
          await stripeAPI.refunds.create(
            { payment_intent: checkoutPaymentIntentId },
            { idempotencyKey: `booking-conflict-${checkoutPaymentIntentId}` },
          )
        } catch (refundError) {
          logger.error('[booking.checkout] Failed to refund payment after booking conflict', refundError)
          res.status(500).send('Booking unavailable. Payment refund requires support review.')
          return
        }
      }
      res.status(409).send(err.message)
      return
    }
    logger.error(`[booking.checkout] ${i18n.t('ERROR')}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Notify driver and send push notification.
 *
 * @async
 * @param {env.Booking} booking
 * @returns {void}
 */
const notifyDriver = async (booking: env.Booking) => {
  const driver = await User.findById(booking.driver)
  if (!driver) {
    logger.info(`Driver ${booking.driver} not found`)
    return
  }

  i18n.locale = driver.language

  const message = `${i18n.t('BOOKING_UPDATED_NOTIFICATION_PART1')} ${booking._id} ${i18n.t('BOOKING_UPDATED_NOTIFICATION_PART2')}`
  const notification = new Notification({
    user: driver._id,
    message,
    booking: booking._id,
  })
  await notification.save()

  let counter = await NotificationCounter.findOne({ user: driver._id })
  if (counter && typeof counter.count !== 'undefined') {
    counter.count += 1
    await counter.save()
  } else {
    counter = new NotificationCounter({ user: driver._id, count: 1 })
    await counter.save()
  }

  // mail
  if (driver.enableEmailNotifications && !(process.env.NODE_ENV === 'development' && env.FYP_DEMO_MODE)) {
    const mailOptions: SendMailOptions = {
      from: env.SMTP_FROM,
      to: driver.email,
      subject: message,
      html: `<p>
    ${i18n.t('HELLO')}${driver.fullName},<br><br>
    ${message}<br><br>
    ${helper.joinURL(env.FRONTEND_HOST, `booking?b=${booking._id}`)}<br><br>
    ${i18n.t('REGARDS')}<br>
    </p>`,
    }
    await mailHelper.sendMail(mailOptions)
  }

  // push notification
  const pushToken = await PushToken.findOne({ user: driver._id })
  if (pushToken) {
    const { token } = pushToken
    const expo = new Expo({ accessToken: env.EXPO_ACCESS_TOKEN })

    if (!Expo.isExpoPushToken(token)) {
      logger.info(`Push token ${token} is not a valid Expo push token.`)
      return
    }

    const messages: ExpoPushMessage[] = [
      {
        to: token,
        sound: 'default',
        body: message,
        data: {
          user: driver._id,
          notification: notification._id,
          booking: booking._id,
        },
      },
    ]

    // The Expo push notification service accepts batches of notifications so
    // that you don't need to send 1000 requests to send 1000 notifications. We
    // recommend you batch your notifications to reduce the number of requests
    // and to compress them (notifications with similar content will get
    // compressed).
    const chunks = expo.chunkPushNotifications(messages)
    const tickets: ExpoPushTicket[] = [];

    (async () => {
      // Send the chunks to the Expo push notification service. There are
      // different strategies you could use. A simple one is to send one chunk at a
      // time, which nicely spreads the load out over time:
      for (const chunk of chunks) {
        try {
          const ticketChunks = await expo.sendPushNotificationsAsync(chunk)

          tickets.push(...ticketChunks)

          // NOTE: If a ticket contains an error code in ticket.details.error, you
          // must handle it appropriately. The error codes are listed in the Expo
          // documentation:
          // https://docs.expo.io/push-notifications/sending-notifications/#individual-errors
          for (const ticketChunk of ticketChunks) {
            if (ticketChunk.status === 'ok') {
              logger.info(`Push notification sent: ${ticketChunk.id}`)
            } else {
              throw new Error(ticketChunk.message)
            }
          }
        } catch (error) {
          logger.error('Error while sending push notification', error)
        }
      }
    })()
  }
}

/**
 * Update Booking.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const update = async (req: Request, res: Response) => {
  try {
    const { body }: { body: bookcarsTypes.UpsertBookingPayload } = req
    const booking = await Booking.findById(body.booking._id)

    if (booking) {
      // begin of security check
      const sessionUserId = req.user?._id
      const sessionUser = await User.findById(sessionUserId)
      if (!sessionUser || sessionUser.type === bookcarsTypes.UserType.User || (sessionUser.type === bookcarsTypes.UserType.Supplier && sessionUserId !== booking.supplier?.toString())) {
        logger.error(`[booking.update] Unauthorized attempt to update booking ${booking._id.toString()} by user ${sessionUserId}`)
        res.status(403).send('Forbidden: You cannot update booking information')
        return
      }

      const targetCarId = typeof body.booking.car === 'string' ? body.booking.car : String(body.booking.car || '')
      if (!helper.isValidObjectId(targetCarId)) {
        res.status(400).send(i18n.t('ERROR') + 'Invalid car')
        return
      }

      const targetCar = await Car.findById(targetCarId)
      if (!targetCar) {
        res.status(400).send(i18n.t('ERROR') + 'Car not found')
        return
      }

      if (sessionUser.type === bookcarsTypes.UserType.Supplier) {
        if (targetCar.supplier?.toString() !== sessionUser._id.toString()) {
          logger.error(`[booking.update] Unauthorized attempt by supplier ${sessionUserId} to assign booking ${booking._id.toString()} to car ${targetCar._id} owned by ${targetCar.supplier}`)
          res.status(403).send('Forbidden: You cannot assign a booking to another supplier\'s car')
          return
        }
        body.booking.supplier = sessionUser._id.toString()
      } else if (body.booking.supplier && body.booking.supplier.toString() !== targetCar.supplier?.toString()) {
        res.status(400).send(i18n.t('ERROR') + 'Invalid supplier')
        return
      }
      // end of security check

      if (!body.booking.additionalDriver && booking._additionalDriver) {
        await AdditionalDriver.deleteOne({ _id: booking._additionalDriver })
      }

      if (body.additionalDriver) {
        const {
          fullName,
          email,
          phone,
          birthDate,
        } = body.additionalDriver

        if (booking._additionalDriver) {
          const additionalDriver = await AdditionalDriver.findOne({ _id: booking._additionalDriver })
          if (!additionalDriver) {
            const msg = `Additional Driver ${booking._additionalDriver} not found`
            logger.info(msg)
            res.status(204).send(msg)
            return
          }
          additionalDriver.fullName = fullName
          additionalDriver.email = email
          additionalDriver.phone = phone
          additionalDriver.birthDate = birthDate
          await additionalDriver.save()
        } else {
          const additionalDriver = new AdditionalDriver({
            fullName,
            email,
            phone,
            birthDate,
          })

          await additionalDriver.save()
          booking._additionalDriver = additionalDriver._id
        }
      }

      const {
        supplier,
        car,
        driver,
        pickupLocation,
        dropOffLocation,
        from,
        to,
        status,
        cancellation,
        amendments,
        theftProtection,
        collisionDamageWaiver,
        fullInsurance,
        additionalDriver,
        price,
        isDeposit,
        isPayedInFull
      } = body.booking

      const previousStatus = booking.status

      booking.supplier = new mongoose.Types.ObjectId(supplier as string)
      booking.car = new mongoose.Types.ObjectId(car as string)
      booking.driver = new mongoose.Types.ObjectId(driver as string)
      booking.pickupLocation = new mongoose.Types.ObjectId(pickupLocation as string)
      booking.dropOffLocation = new mongoose.Types.ObjectId(dropOffLocation as string)
      booking.from = from
      booking.to = to
      booking.status = status
      booking.cancellation = cancellation
      booking.amendments = amendments
      booking.theftProtection = theftProtection
      booking.collisionDamageWaiver = collisionDamageWaiver
      booking.fullInsurance = fullInsurance
      booking.additionalDriver = additionalDriver
      booking.price = price as number
      booking.isDeposit = isDeposit || false
      booking.isPayedInFull = isPayedInFull || false

      if (!additionalDriver && booking._additionalDriver) {
        booking._additionalDriver = undefined
      }

      await saveBookingWithAvailability(booking)

      if (previousStatus !== status) {
        // notify driver
        await notifyDriver(booking)
      }

      res.json(booking)
      return
    }

    logger.error('[booking.update] Booking not found:', body.booking._id)
    res.sendStatus(204)
  } catch (err) {
    if (err instanceof BookingConflictError) {
      res.status(409).send(err.message)
      return
    }
    logger.error(`[booking.update] ${i18n.t('ERROR')} ${JSON.stringify(req.body)}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Update Booking Status.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const updateStatus = async (req: Request, res: Response) => {
  try {
    const { body }: { body: bookcarsTypes.UpdateStatusPayload } = req
    const { ids: _ids, status } = body
    const ids = _ids.map((id) => new mongoose.Types.ObjectId(id))

    // begin of security check
    const sessionUserId = req.user?._id
    const sessionUser = await User.findById(sessionUserId)

    if (!sessionUser || sessionUser.type === bookcarsTypes.UserType.User) {
      logger.error(`[booking.updateStatus] Unauthorized attempt to update status by user ${sessionUserId}`)
      res.status(403).send('Forbidden: You cannot update booking status')
      return
    }

    const filter: Record<string, any> = { _id: { $in: ids } }
    if (sessionUser.type === bookcarsTypes.UserType.Supplier) {
      filter.supplier = sessionUserId
    }
    // end of security check

    const bookings = await Booking.find(filter)

    if (bookings.length !== ids.length) {
      res.sendStatus(403)
      return
    }

    const previousStatuses = bookings.map((booking) => booking.status)
    for (const booking of bookings) {
      booking.status = status as bookcarsTypes.BookingStatus
    }
    await saveBookingsWithAvailability(bookings)

    for (const [index, booking] of bookings.entries()) {
      if (previousStatuses[index] !== status) {
        await notifyDriver(booking)
      }
    }

    res.sendStatus(200)
  } catch (err) {
    if (err instanceof BookingConflictError) {
      res.status(409).send(err.message)
      return
    }
    logger.error(`[booking.updateStatus] ${i18n.t('ERROR')} ${JSON.stringify(req.body)}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Delete Bookings.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const deleteBookings = async (req: Request, res: Response) => {
  try {
    const { body }: { body: string[] } = req
    const ids = body.map((id) => new mongoose.Types.ObjectId(id))

    const sessionUserId = req.user?._id
    const sessionUser = await User.findById(sessionUserId)

    let unauthorizedAttemptLogged = false
    for (const id of ids) {
      const booking = await Booking.findById(id)

      if (booking) {
        // begin of security check
        if (!sessionUser || sessionUser.type === bookcarsTypes.UserType.User || (sessionUser.type === bookcarsTypes.UserType.Supplier && sessionUserId !== booking.supplier?.toString())) {
          logger.error(`[booking.deleteBookings] Unauthorized attempt to delete booking ${booking._id.toString()} by user ${sessionUserId}`)
          unauthorizedAttemptLogged = true
          continue
        }
        // end of security check

        await booking.deleteOne()
        await AdditionalDriver.deleteOne({ _id: booking._additionalDriver })
      }
    }

    if (unauthorizedAttemptLogged) {
      res.status(403).send('Forbidden: You cannot delete some of the bookings')
      return
    }

    res.sendStatus(200)
  } catch (err) {
    logger.error(`[booking.deleteBookings] ${i18n.t('ERROR')} ${JSON.stringify(req.body)}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Delete temporary Booking created from checkout session.
 *
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const deleteTempBooking = async (req: Request, res: Response) => {
  const { bookingId, sessionId } = req.params

  try {
    const booking = await Booking.findOne({ _id: bookingId, sessionId, status: bookcarsTypes.BookingStatus.Void, expireAt: { $ne: null } })
    if (booking) {
      const user = await User.findOne({ _id: booking.driver, verified: false, expireAt: { $ne: null } })
      await user?.deleteOne()
    }
    await booking?.deleteOne()
    res.sendStatus(200)
  } catch (err) {
    logger.error(`[booking.deleteTempBooking] ${i18n.t('ERROR')} ${JSON.stringify({ bookingId, sessionId })}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Get Booking by ID.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const getBooking = async (req: Request, res: Response) => {
  const { id } = req.params
  const sessionId = req.query.sessionId as string | undefined

  try {
    const sessionUserId = req.user?._id
    const sessionUser = sessionUserId ? await User.findById(sessionUserId) : null

    const booking = await Booking.findById(id)
      .populate<{ supplier: env.UserInfo }>('supplier')
      .populate<{ car: env.CarInfo }>({
        path: 'car',
        populate: {
          path: 'supplier',
          model: 'User',
        },
      })
      .populate<{ driver: env.UserInfo }>({
        path: 'driver',
        select: '_id fullName avatar',
      })
      .populate<{ pickupLocation: env.LocationInfo }>({
        path: 'pickupLocation',
        populate: {
          path: 'values',
          model: 'LocationValue',
        },
      })
      .populate<{ dropOffLocation: env.LocationInfo }>({
        path: 'dropOffLocation',
        populate: {
          path: 'values',
          model: 'LocationValue',
        },
      })
      .populate<{ _additionalDriver: env.AdditionalDriver }>('_additionalDriver')
      .lean()

    if (booking) {
      // 1. SessionId Token Check (for unauthenticated checkout session confirmation)
      const isValidSession = !!sessionId && booking.sessionId === sessionId

      // 2. Role-Based Authorization Check
      const isOwner = !!sessionUserId && booking.driver._id?.toString() === sessionUserId
      const isSupplier = !!sessionUser && sessionUser.type === bookcarsTypes.UserType.Supplier && booking.supplier._id?.toString() === sessionUserId
      const isAdmin = !!sessionUser && sessionUser.type === bookcarsTypes.UserType.Admin

      if (!isValidSession && !isOwner && !isSupplier && !isAdmin) {
        logger.error(`[booking.getBooking] Forbidden access to booking ${id}`)
        res.status(403).send('Forbidden: Access denied')
        return
      }

      if (isOwner || isAdmin || isValidSession) {
        const customerKyc = await User.findById(booking.driver._id).select('cnicNumber')
        booking.driver.cnicNumber = customerKyc?.cnicNumber
      }

      const { language } = req.params

      booking.supplier = {
        _id: booking.supplier._id,
        fullName: booking.supplier.fullName,
        avatar: booking.supplier.avatar,
        payLater: booking.supplier.payLater,
        priceChangeRate: booking.supplier.priceChangeRate,
      }

      booking.car.supplier = {
        _id: booking.car.supplier._id,
        fullName: booking.car.supplier.fullName,
        avatar: booking.car.supplier.avatar,
        payLater: booking.car.supplier.payLater,
        priceChangeRate: booking.car.supplier.priceChangeRate,
      }

      booking.pickupLocation.name = resolveLocationTranslation(booking.pickupLocation.values, String(language))
      booking.dropOffLocation.name = resolveLocationTranslation(booking.dropOffLocation.values, String(language))

      res.json(booking)
      return
    }

    logger.error('[booking.getBooking] Booking not found:', id)
    res.sendStatus(204)
  } catch (err) {
    logger.error(`[booking.getBooking] ${i18n.t('ERROR')} ${id}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Get Booking by sessionId.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const getBookingId = async (req: Request, res: Response) => {
  const { sessionId } = req.params

  try {
    const booking = await Booking.findOne({ sessionId })

    if (!booking) {
      logger.error('[booking.getBookingId] Booking not found (sessionId):', sessionId)
      res.sendStatus(204)
      return
    }
    res.json(booking?._id.toString())
  } catch (err) {
    logger.error(`[booking.getBookingId] (sessionId) ${i18n.t('ERROR')} ${sessionId}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Get Bookings.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const getBookings = async (req: Request, res: Response) => {
  try {
    const { body }: { body: bookcarsTypes.GetBookingsPayload } = req
    const page = Number.parseInt(req.params.page as string, 10)
    const size = Number.parseInt(req.params.size as string, 10)
    let suppliers = body.suppliers.map((id) => new mongoose.Types.ObjectId(id))
    const {
      statuses,
      // user,
      car,
    } = body
    const from = (body.filter && body.filter.from && new Date(body.filter.from)) || null
    const dateBetween = (body.filter && body.filter.dateBetween && new Date(body.filter.dateBetween)) || null
    const to = (body.filter && body.filter.to && new Date(body.filter.to)) || null
    const pickupLocation = (body.filter && body.filter.pickupLocation) || null
    const dropOffLocation = (body.filter && body.filter.dropOffLocation) || null
    let keyword = (body.filter && body.filter.keyword) || ''
    const options = 'i'

    // begin of security check
    const sessionUserId = req.user?._id
    const sessionUser = await User.findById(sessionUserId)
    if (!sessionUser) {
      logger.error(`[booking.getBookings] Unauthorized attempt to get bookings by user ${sessionUserId}`)
      res.status(403).send('Forbidden: You cannot get booking information')
      return
    }
    if (sessionUser.type === bookcarsTypes.UserType.Supplier) {
      suppliers = [new mongoose.Types.ObjectId(sessionUserId)]
    }
    // end of security check

    const $match: mongoose.QueryFilter<any> = {
      $and: [{ 'supplier._id': { $in: suppliers } }, { status: { $in: statuses } }, { expireAt: null }],
    }

    if (sessionUser.type === bookcarsTypes.UserType.User) {
      $match.$and!.push({ 'driver._id': { $eq: new mongoose.Types.ObjectId(sessionUser._id) } })
    }

    // if (user) {
    //   $match.$and!.push({ 'driver._id': { $eq: new mongoose.Types.ObjectId(user) } })
    // }
    if (car) {
      $match.$and!.push({ 'car._id': { $eq: new mongoose.Types.ObjectId(car) } })
    }

    if (dateBetween) {
      const dateBetweenStart = new Date(dateBetween)
      dateBetweenStart.setHours(0, 0, 0, 0)
      const dateBetweenEnd = new Date(dateBetween)
      dateBetweenEnd.setHours(23, 59, 59, 999)

      $match.$and!.push({
        $and: [
          { from: { $lte: dateBetweenEnd } },
          { to: { $gte: dateBetweenStart } },
        ],
      })
    } else if (from) {
      $match.$and!.push({ from: { $gte: from } }) // $from >= from
    }

    if (to) {
      $match.$and!.push({ to: { $lte: to } })// $to < to
    }
    if (pickupLocation) {
      $match.$and!.push({ 'pickupLocation._id': { $eq: new mongoose.Types.ObjectId(pickupLocation) } })
    }
    if (dropOffLocation) {
      $match.$and!.push({ 'dropOffLocation._id': { $eq: new mongoose.Types.ObjectId(dropOffLocation) } })
    }
    if (keyword) {
      const isObjectId = helper.isValidObjectId(keyword)
      if (isObjectId) {
        $match.$and!.push({
          _id: { $eq: new mongoose.Types.ObjectId(keyword) },
        })
      } else {
        keyword = escapeStringRegexp(keyword)
        $match.$and!.push({
          $or: [
            { 'supplier.fullName': { $regex: keyword, $options: options } },
            { 'driver.fullName': { $regex: keyword, $options: options } },
            { 'car.name': { $regex: keyword, $options: options } },
          ],
        })
      }
    }

    const { language } = req.params

    const data = await Booking.aggregate([
      {
        $lookup: {
          from: 'User',
          let: { supplierId: '$supplier' },
          pipeline: [
            {
              $match: { $expr: { $eq: ['$_id', '$$supplierId'] } },
            },
          ],
          as: 'supplier',
        },
      },
      { $unwind: { path: '$supplier', preserveNullAndEmptyArrays: false } },
      {
        $lookup: {
          from: 'Car',
          let: { carId: '$car' },
          pipeline: [
            {
              $match: { $expr: { $eq: ['$_id', '$$carId'] } },
            },
          ],
          as: 'car',
        },
      },
      { $unwind: { path: '$car', preserveNullAndEmptyArrays: false } },
      {
        $lookup: {
          from: 'User',
          let: { driverId: '$driver' },
          pipeline: [
            {
              $match: { $expr: { $eq: ['$_id', '$$driverId'] } },
            },
            {
              $project: { _id: 1, fullName: 1, avatar: 1 },
            },
          ],
          as: 'driver',
        },
      },
      { $unwind: { path: '$driver', preserveNullAndEmptyArrays: false } },
      {
        $lookup: {
          from: 'Location',
          let: { pickupLocationId: '$pickupLocation' },
          pipeline: [
            {
              $match: { $expr: { $eq: ['$_id', '$$pickupLocationId'] } },
            },
            {
              $lookup: {
                from: 'LocationValue',
                let: { values: '$values' },
                pipeline: [
                  {
                    $match: {
                      $and: [{ $expr: { $in: ['$_id', '$$values'] } }, { $expr: { $eq: ['$language', language] } }],
                    },
                  },
                ],
                as: 'value',
              },
            },
            {
              $addFields: { name: '$value.value' },
            },
          ],
          as: 'pickupLocation',
        },
      },
      {
        $unwind: { path: '$pickupLocation', preserveNullAndEmptyArrays: false },
      },
      {
        $lookup: {
          from: 'Location',
          let: { dropOffLocationId: '$dropOffLocation' },
          pipeline: [
            {
              $match: { $expr: { $eq: ['$_id', '$$dropOffLocationId'] } },
            },
            {
              $lookup: {
                from: 'LocationValue',
                let: { values: '$values' },
                pipeline: [
                  {
                    $match: {
                      $and: [{ $expr: { $in: ['$_id', '$$values'] } }, { $expr: { $eq: ['$language', language] } }],
                    },
                  },
                ],
                as: 'value',
              },
            },
            {
              $addFields: { name: '$value.value' },
            },
          ],
          as: 'dropOffLocation',
        },
      },
      {
        $unwind: {
          path: '$dropOffLocation',
          preserveNullAndEmptyArrays: false,
        },
      },
      {
        $match,
      },
      {
        $facet: {
          resultData: [{ $sort: { createdAt: -1, _id: 1 } }, { $skip: (page - 1) * size }, { $limit: size }],
          pageInfo: [
            {
              $count: 'totalRecords',
            },
          ],
        },
      },
    ])

    const bookings: env.BookingInfo[] = data[0].resultData

    for (const booking of bookings) {
      const { _id, fullName, avatar, priceChangeRate } = booking.supplier
      booking.supplier = { _id, fullName, avatar, priceChangeRate }
    }

    res.json(data)
  } catch (err) {
    logger.error(`[booking.getBookings] ${i18n.t('ERROR')} ${JSON.stringify(req.body)}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Check if a driver has Bookings.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const hasBookings = async (req: Request, res: Response) => {
  const { driver } = req.params

  try {
    const count = await Booking
      .find({
        driver: new mongoose.Types.ObjectId(driver as string),
      })
      .limit(1)
      .countDocuments()

    if (count === 1) {
      res.sendStatus(200)
      return
    }

    res.sendStatus(204)
  } catch (err) {
    logger.error(`[booking.hasBookings] ${i18n.t('ERROR')} ${driver}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/**
 * Cancel a Booking.
 *
 * @export
 * @async
 * @param {Request} req
 * @param {Response} res
 * @returns {unknown}
 */
export const getPendingManualPayments = async (req: Request, res: Response) => {
  const filter: Record<string, unknown> = {
    paymentMethod: { $in: ['jazzCash', 'easypaisa'] },
    paymentVerificationStatus: 'pending',
  }
  if (req.user?.type === bookcarsTypes.UserType.Supplier) {
    filter.supplier = new mongoose.Types.ObjectId(req.user._id)
  }
  const rows = await Booking.find(filter)
    .populate('driver', 'fullName email phone')
    .populate('car', 'name licensePlate')
    .populate('supplier', 'fullName')
    .sort({ createdAt: -1 })
    .lean()
  res.json(rows)
}

export const reviewManualPayment = async (req: Request, res: Response) => {
  const id = String(req.params.id)
  if (!helper.isValidObjectId(id)) {
    res.status(400).json({ message: 'Invalid booking ID' })
    return
  }
  const status = String(req.body?.status || '')
  if (!['pending', 'verified', 'rejected'].includes(status)) {
    res.status(400).json({ message: 'Payment verification status must be pending, verified, or rejected' })
    return
  }
  const booking = await Booking.findById(id)
  if (!booking) {
    res.status(404).json({ message: 'Booking not found' })
    return
  }
  if (req.user?.type !== bookcarsTypes.UserType.Admin
    && booking.supplier.toString() !== req.user?._id) {
    res.status(403).json({ message: 'Forbidden: booking does not belong to this supplier' })
    return
  }
  if (!['jazzCash', 'easypaisa'].includes(booking.paymentMethod || '')) {
    res.status(400).json({ message: 'This booking does not use manual payment verification' })
    return
  }
  booking.paymentVerificationStatus = status as 'pending' | 'verified' | 'rejected'
  if (status === 'verified') {
    booking.status = booking.isDeposit
      ? bookcarsTypes.BookingStatus.Deposit
      : bookcarsTypes.BookingStatus.Paid
  }
  if (status === 'rejected') {
    booking.status = bookcarsTypes.BookingStatus.Cancelled
  }
  await saveBookingWithAvailability(booking)
  res.json(booking)
}

export const cancelBooking = async (req: Request, res: Response) => {
  const { id } = req.params

  try {
    const booking = await Booking
      .findOne({
        _id: new mongoose.Types.ObjectId(id as string),
      })
      .populate<{ supplier: env.User }>('supplier')
      .populate<{ driver: env.User }>('driver')

    if (booking && booking.cancellation && !booking.cancelRequest) {
      // begin of security check
      const sessionUserId = req.user?._id
      const sessionUser = sessionUserId ? await User.findById(sessionUserId) : null

      const isOwner = !!sessionUserId && booking.driver._id.toString() === sessionUserId
      const isSupplier = !!sessionUser && sessionUser.type === bookcarsTypes.UserType.Supplier && booking.supplier._id?.toString() === sessionUserId
      const isAdmin = !!sessionUser && sessionUser.type === bookcarsTypes.UserType.Admin

      if (!isOwner && !isSupplier && !isAdmin) {
        logger.error(`[booking.cancelBooking] Forbidden attempt to cancel booking ${id} by user ${sessionUserId}`)
        res.status(403).send('Forbidden: You cannot cancel this booking')
        return
      }
      // end of security check

      if (booking.from <= new Date() || ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(booking.lifecycleStatus || '')) {
        res.status(409).json({ message: 'Only upcoming bookings can be cancelled.' })
        return
      }
      booking.cancelRequest = true
      booking.status = bookcarsTypes.BookingStatus.Cancelled
      booking.lifecycleStatus = 'CANCELLED'
      await booking.save()

      // Notify supplier
      const supplier = await User.findById(booking.supplier)
      if (!supplier) {
        logger.info(`Supplier ${booking.supplier} not found`)
        res.sendStatus(204)
        return
      }
      i18n.locale = supplier.language
      await notify(booking.driver, booking._id.toString(), supplier, i18n.t('CANCEL_BOOKING_NOTIFICATION'))

      // Notify admin
      const admin = !!env.ADMIN_EMAIL && (await User.findOne({ email: env.ADMIN_EMAIL, type: bookcarsTypes.UserType.Admin }))
      if (admin) {
        i18n.locale = admin.language
        await notify(booking.driver, booking._id.toString(), admin, i18n.t('CANCEL_BOOKING_NOTIFICATION'))
      }

      res.sendStatus(200)
      return
    }

    res.sendStatus(204)
  } catch (err) {
    logger.error(`[booking.cancelBooking] ${i18n.t('ERROR')} ${id}`, err)
    res.status(400).send(i18n.t('ERROR') + err)
  }
}

/** Explicit trip lifecycle, separate from legacy payment-oriented status labels. */
export const updateLifecycle = async (req: Request, res: Response) => {
  const id = String(req.params.id)
  const next = req.body?.lifecycleStatus as bookcarsTypes.BookingLifecycle
  const transitions: Record<string, string[]> = {
    PENDING_PAYMENT: ['CONFIRMED', 'CANCELLED'], CONFIRMED: ['IN_PROGRESS', 'CANCELLED'],
    IN_PROGRESS: ['COMPLETED'], COMPLETED: [], CANCELLED: [],
  }
  if (!helper.isValidObjectId(id) || !Object.hasOwn(transitions, next)) {
    res.status(400).json({ message: 'A valid booking and lifecycle status are required.' }); return
  }
  const booking = await Booking.findById(id)
  if (!booking) {
 res.status(404).json({ message: 'Booking not found.' }); return 
}
  if (req.user?.type === bookcarsTypes.UserType.Supplier && !booking.supplier.equals(req.user._id)) {
    res.status(403).json({ message: 'This booking belongs to another supplier.' }); return
  }
  const current = booking.lifecycleStatus || (booking.status === bookcarsTypes.BookingStatus.Cancelled ? 'CANCELLED' : booking.paymentState === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING_PAYMENT')
  if (next !== current && !transitions[current]?.includes(next)) {
    res.status(409).json({ message: `Cannot move a ${current} trip to ${next}.` }); return
  }
  if (next === 'CONFIRMED' && booking.paymentState !== 'CONFIRMED') {
    res.status(409).json({ message: 'Confirm payment before confirming the trip.' }); return
  }
  if (next === 'IN_PROGRESS' && !booking.handoverChecklist?.completedAt) {
    res.status(409).json({ message: 'Save the vehicle handover checklist before starting the trip.' }); return
  }
  booking.lifecycleStatus = next
  if (next === 'CANCELLED') {
booking.status = bookcarsTypes.BookingStatus.Cancelled
} else if (next === 'CONFIRMED' || next === 'IN_PROGRESS') {
booking.status = bookcarsTypes.BookingStatus.Reserved
} else if (next === 'COMPLETED') {
booking.status = bookcarsTypes.BookingStatus.PaidInFull
}
  await saveBookingWithAvailability(booking)
  res.json({ lifecycleStatus: booking.lifecycleStatus, status: booking.status })
}
