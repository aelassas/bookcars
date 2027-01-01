import 'dotenv/config'
import request from 'supertest'
import url from 'url'
import path from 'path'
import asyncFs from 'node:fs/promises'
import { nanoid } from 'nanoid'
import { jest } from '@jest/globals'
import * as bookcarsTypes from ':bookcars-types'
import * as databaseHelper from '../src/utils/databaseHelper'
import app from '../src/app'
import * as env from '../src/config/env.config'
import * as testHelper from './testHelper'
import * as helper from '../src/utils/helper'
import Car from '../src/models/Car'
import Booking from '../src/models/Booking'
import DateBasedPrice from '../src/models/DateBasedPrice'
import User from '../src/models/User'
import NotificationCounter from '../src/models/NotificationCounter'

const __filename = url.fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const IMAGE1 = 'bmw-x1.jpg'
const IMAGE1_PATH = path.join(__dirname, `./img/${IMAGE1}`)
const IMAGE2 = 'bmw-x5.jpg'
const IMAGE2_PATH = path.join(__dirname, `./img/${IMAGE2}`)

let SUPPLIER1_ID: string
let SUPPLIER2_ID: string
let LOCATION1_ID: string
let LOCATION2_ID: string
let CAR1_ID: string
let CAR2_ID: string

//
// Connecting and initializing the database before running the test suite
//
beforeAll(async () => {
  testHelper.initializeLogger()

  await databaseHelper.connect(env.DB_URI, false, false)

  await testHelper.initialize()

  // create two suppliers
  const supplierName1 = testHelper.getSupplierName()
  SUPPLIER1_ID = await testHelper.createSupplier(`${supplierName1}@test.bookcars.ma`, supplierName1)
  const supplierName2 = testHelper.getSupplierName()
  SUPPLIER2_ID = await testHelper.createSupplier(`${supplierName2}@test.bookcars.ma`, supplierName2)

  // create two locations
  LOCATION1_ID = await testHelper.createLocation('Location 1 EN', 'Location 1 FR')
  LOCATION2_ID = await testHelper.createLocation('Location 2 EN', 'Location 2 FR')
})

//
// Closing and cleaning the database connection after running the test suite
//
afterAll(async () => {
  await testHelper.close()

  // delete suppliers
  await testHelper.deleteSupplier(SUPPLIER1_ID)
  await testHelper.deleteSupplier(SUPPLIER2_ID)

  // delete locations
  await testHelper.deleteLocation(LOCATION1_ID)
  await testHelper.deleteLocation(LOCATION2_ID)

  await databaseHelper.close()
})

//
// Unit tests
//

describe('POST /api/create-car', () => {
  it('should create a car', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success
    const tempImage = path.join(env.CDN_TEMP_CARS, IMAGE1)
    if (!(await helper.pathExists(tempImage))) {
      await asyncFs.copyFile(IMAGE1_PATH, tempImage)
    }
    const admin = await User.findOne({ email: env.ADMIN_EMAIL, type: bookcarsTypes.UserType.Admin })
    expect(admin).toBeTruthy()
    let notificationCounter = await NotificationCounter.findOne({ user: admin!._id })
    const notificationCount = notificationCounter?.count || 0
    await NotificationCounter.deleteMany({ user: admin!._id })

    const payload: bookcarsTypes.CreateCarPayload = {
      loggedUser: SUPPLIER1_ID,
      name: 'BMW X1',
      licensePlate: 'ABC-1234',
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [LOCATION1_ID],
      dailyPrice: 78,
      discountedDailyPrice: 70,
      hourlyPrice: 10,
      discountedHourlyPrice: 9,
      biWeeklyPrice: 210,
      discountedBiWeeklyPrice: 200,
      weeklyPrice: 490,
      discountedWeeklyPrice: 470,
      monthlyPrice: 2100,
      discountedMonthlyPrice: 2000,
      deposit: 950,
      available: false,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: false,
      image: IMAGE1,
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 9,
      collisionDamageWaiver: 12,
      fullInsurance: 20,
      additionalDriver: 20,
      range: bookcarsTypes.CarRange.Mini,
      multimedia: [bookcarsTypes.CarMultimedia.Bluetooth],
      rating: 3,
      comingSoon: true,
      fullyBooked: true,
      isDateBasedPrice: false,
      dateBasedPrices: [],
    }
    let res = await request(app)
      .post('/api/create-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    const car = res.body
    expect(car.name).toBe(payload.name)
    expect(car.licensePlate).toBe(payload.licensePlate)
    expect(car.supplier).toBe(payload.supplier)
    expect(car.minimumAge).toBe(payload.minimumAge)
    expect(car.locations).toStrictEqual(payload.locations)
    expect(car.dailyPrice).toBe(payload.dailyPrice)
    expect(car.discountedDailyPrice).toBe(payload.discountedDailyPrice)
    expect(car.hourlyPrice).toBe(payload.hourlyPrice)
    expect(car.discountedHourlyPrice).toBe(payload.discountedHourlyPrice)
    expect(car.biWeeklyPrice).toBe(payload.biWeeklyPrice)
    expect(car.discountedBiWeeklyPrice).toBe(payload.discountedBiWeeklyPrice)
    expect(car.weeklyPrice).toBe(payload.weeklyPrice)
    expect(car.discountedWeeklyPrice).toBe(payload.discountedWeeklyPrice)
    expect(car.monthlyPrice).toBe(payload.monthlyPrice)
    expect(car.discountedMonthlyPrice).toBe(payload.discountedMonthlyPrice)
    expect(car.deposit).toBe(payload.deposit)
    expect(car.available).toBe(payload.available)
    expect(car.type).toBe(payload.type)
    expect(car.gearbox).toBe(payload.gearbox)
    expect(car.aircon).toBe(payload.aircon)
    expect(car.seats).toBe(payload.seats)
    expect(car.doors).toBe(payload.doors)
    expect(car.fuelPolicy).toBe(payload.fuelPolicy)
    expect(car.mileage).toBe(payload.mileage)
    expect(car.cancellation).toBe(payload.cancellation)
    expect(car.amendments).toBe(payload.amendments)
    expect(car.theftProtection).toBe(payload.theftProtection)
    expect(car.collisionDamageWaiver).toBe(payload.collisionDamageWaiver)
    expect(car.fullInsurance).toBe(payload.fullInsurance)
    expect(car.additionalDriver).toBe(payload.additionalDriver)
    expect(car.range).toBe(payload.range)
    expect(car.multimedia).toStrictEqual(payload.multimedia)
    expect(car.rating).toBe(payload.rating)
    expect(car.blockOnPay).toBe(true)
    CAR1_ID = res.body._id
    await testHelper.deleteCarNotifications(CAR1_ID)

    // test success date based price
    if (!(await helper.pathExists(tempImage))) {
      await asyncFs.copyFile(IMAGE1_PATH, tempImage)
    }
    const startDate1 = new Date()
    const endDate1 = new Date(startDate1)
    endDate1.setDate(endDate1.getDate() + 1)
    const startDate2 = new Date(endDate1)
    const endDate2 = new Date(startDate2)
    endDate2.setDate(endDate2.getDate() + 1)

    payload.loggedUser = SUPPLIER2_ID
    payload.name = 'BMW X3'
    payload.isDateBasedPrice = true
    payload.dateBasedPrices = [
      {
        startDate: startDate1,
        endDate: endDate1,
        dailyPrice: 30,
      },
      {
        startDate: startDate2,
        endDate: endDate2,
        dailyPrice: 40,
      },
    ]
    res = await request(app)
      .post('/api/create-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body._id).toBeDefined()
    CAR2_ID = res.body._id
    expect(res.body.isDateBasedPrice).toBeTruthy()
    expect(res.body.dateBasedPrices.length).toBe(2)
    for (const dbp of res.body.dateBasedPrices) {
      const dailyBasedPrice = await DateBasedPrice.findById(dbp)
      expect(dailyBasedPrice).toBeTruthy()
    }
    payload.isDateBasedPrice = false
    payload.dateBasedPrices = []
    await testHelper.deleteCarNotifications(CAR2_ID)

    // reset notificationCount
    notificationCounter = await NotificationCounter.findOne({ user: admin!._id })
    if (notificationCounter) {
      notificationCounter.count = notificationCount
    } else {
      notificationCounter = new NotificationCounter({ user: admin!._id, count: notificationCount })
    }
    await notificationCounter.save()

    // test failure (no image)
    payload.image = undefined
    res = await request(app)
      .post('/api/create-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(400)

    // test failure (image not found)
    payload.image = 'unknown.jpg'
    res = await request(app)
      .post('/api/create-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })

  it('should enforce authenticated supplier ownership when a supplier creates a car', async () => {
    const supplier1Token = await testHelper.generateToken(SUPPLIER1_ID)
    const tempImage = path.join(env.CDN_TEMP_CARS, IMAGE1)
    if (!(await helper.pathExists(tempImage))) {
      await asyncFs.copyFile(IMAGE1_PATH, tempImage)
    }

    const payload: bookcarsTypes.CreateCarPayload = {
      loggedUser: SUPPLIER2_ID,
      name: 'Injected Car',
      licensePlate: `INJ-${nanoid(6)}`,
      supplier: SUPPLIER2_ID, // Supplier 1 attempts to assign car to Supplier 2
      minimumAge: 21,
      locations: [LOCATION1_ID],
      dailyPrice: 78,
      discountedDailyPrice: null,
      hourlyPrice: null,
      discountedHourlyPrice: null,
      biWeeklyPrice: null,
      discountedBiWeeklyPrice: null,
      weeklyPrice: null,
      discountedWeeklyPrice: null,
      monthlyPrice: null,
      discountedMonthlyPrice: null,
      deposit: 950,
      available: true,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: IMAGE1,
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 9,
      collisionDamageWaiver: 12,
      fullInsurance: 20,
      additionalDriver: 20,
      range: bookcarsTypes.CarRange.Midi,
      multimedia: [],
      rating: 4,
      isDateBasedPrice: false,
      dateBasedPrices: [],
    }

    const res = await request(app)
      .post('/api/create-car')
      .set(env.X_ACCESS_TOKEN, supplier1Token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body.supplier).toBe(SUPPLIER1_ID)

    const createdCar = await Car.findById(res.body._id)
    expect(createdCar?.supplier.toString()).toBe(SUPPLIER1_ID)
    if (createdCar?.image) {
      const imgPath = path.join(env.CDN_CARS, createdCar.image)
      if (await helper.pathExists(imgPath)) {
        await asyncFs.unlink(imgPath)
      }
    }
    await createdCar?.deleteOne()
    await testHelper.deleteCarNotifications(res.body._id)
  })
})

describe('PUT /api/update-car', () => {
  it('should update a car', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success
    const startDate1 = new Date()
    startDate1.setDate(startDate1.getDate() + 1)
    const endDate1 = new Date(startDate1)
    endDate1.setDate(endDate1.getDate() + 2)
    const startDate2 = new Date(endDate1)
    const endDate2 = new Date(startDate2)
    endDate2.setDate(endDate2.getDate() + 2)

    const startDate3 = new Date(endDate2)
    const endDate3 = new Date(startDate3)
    endDate3.setDate(endDate3.getDate() + 2)

    const car2 = await Car.findById(CAR2_ID)
    expect(car2?.dateBasedPrices.length).toBe(2)

    const dateBasedPrices: bookcarsTypes.DateBasedPrice[] = [
      {
        _id: car2?.dateBasedPrices[0].toString(),
        startDate: startDate1,
        endDate: endDate1,
        dailyPrice: 70,
      },
      {
        startDate: startDate2,
        endDate: endDate2,
        dailyPrice: 80,
      },
      {
        startDate: startDate3,
        endDate: endDate3,
        dailyPrice: 90,
      },
    ]

    const payload: bookcarsTypes.UpdateCarPayload = {
      loggedUser: testHelper.GetRandromObjectIdAsString(),
      _id: CAR2_ID,
      name: 'BMW X5',
      licensePlate: 'DEF-5678',
      supplier: SUPPLIER2_ID,
      minimumAge: 23,
      locations: [LOCATION2_ID],
      dailyPrice: 98,
      discountedDailyPrice: 90,
      hourlyPrice: 12,
      discountedHourlyPrice: 11,
      biWeeklyPrice: 270,
      discountedBiWeeklyPrice: 250,
      weeklyPrice: 630,
      discountedWeeklyPrice: 600,
      monthlyPrice: 2700,
      discountedMonthlyPrice: 2500,
      deposit: 1050,
      available: true,
      type: bookcarsTypes.CarType.Gasoline,
      gearbox: bookcarsTypes.GearboxType.Manual,
      aircon: true,
      seats: 6,
      doors: 5,
      fuelPolicy: bookcarsTypes.FuelPolicy.LikeForLike,
      mileage: 30000,
      cancellation: 7,
      amendments: 3,
      theftProtection: 10,
      collisionDamageWaiver: 13,
      fullInsurance: 21,
      additionalDriver: 22,
      range: bookcarsTypes.CarRange.Midi,
      multimedia: [bookcarsTypes.CarMultimedia.AndroidAuto],
      rating: 4,
      comingSoon: false,
      fullyBooked: false,
      isDateBasedPrice: true,
      dateBasedPrices,
      blockOnPay: false,
    }
    let res = await request(app)
      .put('/api/update-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    const car = res.body
    expect(car.name).toBe(payload.name)
    expect(car.licensePlate).toBe(payload.licensePlate)
    expect(car.supplier).toBe(payload.supplier)
    expect(car.minimumAge).toBe(payload.minimumAge)
    expect(car.locations).toStrictEqual(payload.locations)
    expect(car.dailyPrice).toBe(payload.dailyPrice)
    expect(car.discountedDailyPrice).toBe(payload.discountedDailyPrice)

    expect(car.hourlyPrice).toBe(payload.hourlyPrice)
    expect(car.discountedHourlyPrice).toBe(payload.discountedHourlyPrice)

    expect(car.biWeeklyPrice).toBe(payload.biWeeklyPrice)
    expect(car.discountedBiWeeklyPrice).toBe(payload.discountedBiWeeklyPrice)
    expect(car.weeklyPrice).toBe(payload.weeklyPrice)
    expect(car.discountedWeeklyPrice).toBe(payload.discountedWeeklyPrice)
    expect(car.monthlyPrice).toBe(payload.monthlyPrice)
    expect(car.discountedMonthlyPrice).toBe(payload.discountedMonthlyPrice)
    expect(car.deposit).toBe(payload.deposit)
    expect(car.available).toBe(payload.available)
    expect(car.type).toBe(payload.type)
    expect(car.gearbox).toBe(payload.gearbox)
    expect(car.aircon).toBe(payload.aircon)
    expect(car.seats).toBe(payload.seats)
    expect(car.doors).toBe(payload.doors)
    expect(car.fuelPolicy).toBe(payload.fuelPolicy)
    expect(car.mileage).toBe(payload.mileage)
    expect(car.cancellation).toBe(payload.cancellation)
    expect(car.amendments).toBe(payload.amendments)
    expect(car.theftProtection).toBe(payload.theftProtection)
    expect(car.collisionDamageWaiver).toBe(payload.collisionDamageWaiver)
    expect(car.fullInsurance).toBe(payload.fullInsurance)
    expect(car.additionalDriver).toBe(payload.additionalDriver)
    expect(car.range).toBe(payload.range)
    expect(car.multimedia).toStrictEqual(payload.multimedia)
    expect(car.rating).toBe(payload.rating)
    expect(car.comingSoon).toBe(payload.comingSoon)
    expect(car.fullyBooked).toBe(payload.fullyBooked)
    expect(car.isDateBasedPrice).toBe(payload.isDateBasedPrice)
    expect(car.dateBasedPrices.length).toBe(payload.dateBasedPrices.length)
    expect(car.blockOnPay).toBe(false)

    // test success (dateBasedPrices undefined)
    const car3 = new Car({
      name: 'Renault Clio',
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [LOCATION1_ID],
      dailyPrice: 78,
      deposit: 950,
      available: false,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: 'clio.png',
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 9,
      collisionDamageWaiver: 12,
      fullInsurance: 20,
      additionalDriver: 20,
      range: bookcarsTypes.CarRange.Midi,
    })
    await car3.save()

    payload._id = car3._id.toString()
    payload.dateBasedPrices[0] = {
      _id: testHelper.GetRandromObjectIdAsString(),
      startDate: startDate1,
      endDate: endDate1,
      dailyPrice: 23,
    }
    res = await request(app)
      .put('/api/update-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body.dateBasedPrices.length).toBe(2)
    await car3.deleteOne()
    await DateBasedPrice.deleteMany({ _id: { $in: res.body.dateBasedPrices } })
    payload._id = CAR2_ID

    // test success (booking not found)
    payload._id = testHelper.GetRandromObjectIdAsString()
    res = await request(app)
      .put('/api/update-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(204)

    // test failure (wrong id)
    payload._id = '0'
    res = await request(app)
      .put('/api/update-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(400)

    // test failure (no payload)
    res = await request(app)
      .put('/api/update-car')
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(500)

    await testHelper.signout(token)
  })

  it("should prevent a supplier from transferring a car to another supplier or updating another supplier's car", async () => {
    const supplier1Token = await testHelper.generateToken(SUPPLIER1_ID)
    const supplier2Token = await testHelper.generateToken(SUPPLIER2_ID)

    const car = new Car({
      name: 'Transfer Guard Car',
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [LOCATION1_ID],
      dailyPrice: 78,
      deposit: 950,
      available: true,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: 'guard.png',
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 9,
      collisionDamageWaiver: 12,
      fullInsurance: 20,
      additionalDriver: 20,
      range: bookcarsTypes.CarRange.Midi,
    })
    await car.save()

    try {
      const payload: bookcarsTypes.UpdateCarPayload = {
        loggedUser: SUPPLIER1_ID,
        _id: car._id.toString(),
        name: 'Transfer Guard Car Updated',
        licensePlate: `TRN-${nanoid(6)}`,
        supplier: SUPPLIER2_ID, // Supplier 1 attempts to transfer ownership to Supplier 2
        minimumAge: 21,
        locations: [LOCATION1_ID],
        dailyPrice: 80,
        discountedDailyPrice: null,
        hourlyPrice: null,
        discountedHourlyPrice: null,
        biWeeklyPrice: null,
        discountedBiWeeklyPrice: null,
        weeklyPrice: null,
        discountedWeeklyPrice: null,
        monthlyPrice: null,
        discountedMonthlyPrice: null,
        deposit: 950,
        available: true,
        type: bookcarsTypes.CarType.Diesel,
        gearbox: bookcarsTypes.GearboxType.Automatic,
        aircon: true,
        seats: 5,
        doors: 4,
        fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
        mileage: -1,
        cancellation: 0,
        amendments: 0,
        theftProtection: 9,
        collisionDamageWaiver: 12,
        fullInsurance: 20,
        additionalDriver: 20,
        range: bookcarsTypes.CarRange.Midi,
        multimedia: [],
        rating: 4,
        isDateBasedPrice: false,
        dateBasedPrices: [],
      }

      // Supplier 2 cannot update Supplier 1's car
      let res = await request(app)
        .put('/api/update-car')
        .set(env.X_ACCESS_TOKEN, supplier2Token)
        .send(payload)
      expect(res.statusCode).toBe(403)

      // Supplier 1 updates own car, but supplier field remains locked to SUPPLIER1_ID
      res = await request(app)
        .put('/api/update-car')
        .set(env.X_ACCESS_TOKEN, supplier1Token)
        .send(payload)
      expect(res.statusCode).toBe(200)
      expect(res.body.supplier).toBe(SUPPLIER1_ID)
      expect((await Car.findById(car._id))?.supplier.toString()).toBe(SUPPLIER1_ID)
    } finally {
      await car.deleteOne()
    }
  })
})

describe('POST /api/delete-car-image/:id', () => {
  it('should delete a car image', async () => {
    const token = await testHelper.signinAsAdmin()
    const supplier1Token = await testHelper.generateToken(SUPPLIER1_ID)
    const supplier2Token = await testHelper.generateToken(SUPPLIER2_ID)

    // test failure (Supplier 2 cannot delete Supplier 1's car image)
    const car = await Car.findById(CAR1_ID)
    const image = path.join(env.CDN_CARS, car?.image as string)
    let imageExists = await helper.pathExists(image)
    expect(imageExists).toBeTruthy()
    let res = await request(app)
      .post(`/api/delete-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, supplier2Token)
    expect(res.statusCode).toBe(403)
    imageExists = await helper.pathExists(image)
    expect(imageExists).toBeTruthy()
    expect((await Car.findById(CAR1_ID))?.image).toBeTruthy()

    // test success (Supplier 1 can delete own car image)
    res = await request(app)
      .post(`/api/delete-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, supplier1Token)
    expect(res.statusCode).toBe(200)
    imageExists = await helper.pathExists(image)
    expect(imageExists).toBeFalsy()

    // test success (no image)
    car!.image = ''
    await car?.save()
    res = await request(app)
      .post(`/api/delete-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)

    // test success (image not found)
    car!.image = `${nanoid()}.jpg`
    await car?.save()
    res = await request(app)
      .post(`/api/delete-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)

    // test success (car not found)
    res = await request(app)
      .post(`/api/delete-car-image/${testHelper.GetRandromObjectIdAsString()}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(204)

    // test failure (wrong car id)
    res = await request(app)
      .post('/api/delete-car-image/0')
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })
})

describe('POST /api/create-car-image', () => {
  it('should create a car image', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success
    let res = await request(app)
      .post('/api/create-car-image')
      .set(env.X_ACCESS_TOKEN, token)
      .attach('image', IMAGE1_PATH)
    expect(res.statusCode).toBe(200)
    const filename = res.body as string
    const filePath = path.join(env.CDN_TEMP_CARS, filename)
    const imageExists = await helper.pathExists(filePath)
    expect(imageExists).toBeTruthy()
    await asyncFs.unlink(filePath)

    // test failure (image file not attached)
    res = await request(app)
      .post('/api/create-car-image')
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })
})

describe('POST /api/update-car-image/:id', () => {
  it('should update a car image', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success
    let res = await request(app)
      .post(`/api/update-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
      .attach('image', IMAGE2_PATH)
    expect(res.statusCode).toBe(200)
    const filename = res.body as string
    const imageExists = await helper.pathExists(path.join(env.CDN_CARS, filename))
    expect(imageExists).toBeTruthy()
    const car = await Car.findById(CAR1_ID)
    expect(car).not.toBeNull()
    expect(car?.image).toBe(filename)

    // test success (image not found)
    car!.image = `${nanoid()}.jpg`
    await car?.save()
    res = await request(app)
      .post(`/api/update-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
      .attach('image', IMAGE2_PATH)
    expect(res.statusCode).toBe(200)
    car!.image = filename
    await car?.save()

    // test failure (image not attached)
    res = await request(app)
      .post(`/api/update-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(400)

    // test success (car not found)
    res = await request(app)
      .post(`/api/update-car-image/${testHelper.GetRandromObjectIdAsString()}`)
      .set(env.X_ACCESS_TOKEN, token)
      .attach('image', IMAGE1_PATH)
    expect(res.statusCode).toBe(204)

    // test success (car found)
    res = await request(app)
      .post(`/api/update-car-image/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
      .attach('image', IMAGE1_PATH)
    expect(res.statusCode).toBe(200)

    // test failure (wrong car id)
    res = await request(app)
      .post('/api/update-car-image/0')
      .set(env.X_ACCESS_TOKEN, token)
      .attach('image', IMAGE1_PATH)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })
})

describe('POST /api/delete-temp-car-image/:image', () => {
  it('should delete a temporary car image', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success
    const tempImage = path.join(env.CDN_TEMP_CARS, IMAGE1)
    if (!(await helper.pathExists(tempImage))) {
      await asyncFs.copyFile(IMAGE1_PATH, tempImage)
    }
    let res = await request(app)
      .post(`/api/delete-temp-car-image/${IMAGE1}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)
    const tempImageExists = await helper.pathExists(tempImage)
    expect(tempImageExists).toBeFalsy()

    // test failure (image not found)
    res = await request(app)
      .post('/api/delete-temp-car-image/unknown.jpg')
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })
})

describe('GET /api/car/:id/:language', () => {
  it('should return a car', async () => {
    // test success
    let res = await request(app)
      .get(`/api/car/${CAR1_ID}/${testHelper.LANGUAGE}`)
    expect(res.statusCode).toBe(200)
    expect(res.body.name).toBe('BMW X1')

    res = await request(app)
      .get(`/api/car/${CAR2_ID}/${testHelper.LANGUAGE}`)
    expect(res.statusCode).toBe(200)
    expect(res.body.name).toBe('BMW X5')

    // test success (car not found)
    res = await request(app)
      .get(`/api/car/${testHelper.GetRandromObjectIdAsString()}/${testHelper.LANGUAGE}`)
    expect(res.statusCode).toBe(204)

    // test failure (wrong car id)
    res = await request(app)
      .get(`/api/car/0/${testHelper.LANGUAGE}`)
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /api/cars/:page/:size', () => {
  it('should return cars', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success (full filter)
    const payload: bookcarsTypes.GetCarsPayload = {
      suppliers: [SUPPLIER2_ID],
      carType: [bookcarsTypes.CarType.Diesel, bookcarsTypes.CarType.Gasoline],
      gearbox: [bookcarsTypes.GearboxType.Manual, bookcarsTypes.GearboxType.Automatic],
      mileage: [bookcarsTypes.Mileage.Limited, bookcarsTypes.Mileage.Unlimited],
      availability: [bookcarsTypes.Availablity.Available, bookcarsTypes.Availablity.Unavailable],
      deposit: -1,
      ranges: [
        bookcarsTypes.CarRange.Mini,
        bookcarsTypes.CarRange.Midi,
        bookcarsTypes.CarRange.Maxi,
        bookcarsTypes.CarRange.Scooter,
      ],
      multimedia: [
        bookcarsTypes.CarMultimedia.AndroidAuto,
      ],
      rating: 4,
      seats: 6,
      carSpecs: {
        aircon: true,
        moreThanFiveSeats: true,
        moreThanFourDoors: true,
      },
      fuelPolicy: [bookcarsTypes.FuelPolicy.LikeForLike],
    }
    let res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    // test success (filter)
    payload.rating = undefined
    payload.ranges = undefined
    payload.multimedia = undefined
    payload.fuelPolicy = undefined
    payload.carSpecs!.aircon = undefined
    payload.carSpecs!.moreThanFourDoors = undefined
    payload.carSpecs!.moreThanFiveSeats = undefined
    payload.seats = -1
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)
    payload.rating = 4
    payload.ranges = [
      bookcarsTypes.CarRange.Mini,
      bookcarsTypes.CarRange.Midi,
      bookcarsTypes.CarRange.Maxi,
      bookcarsTypes.CarRange.Scooter,
    ]
    payload.multimedia = [bookcarsTypes.CarMultimedia.AndroidAuto]
    payload.fuelPolicy = [bookcarsTypes.FuelPolicy.LikeForLike]

    // test success (no seats no carSpecs)
    payload.seats = undefined
    payload.carSpecs = undefined
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)
    payload.carSpecs = {}
    payload.carSpecs!.aircon = true
    payload.carSpecs!.moreThanFourDoors = true
    payload.carSpecs!.moreThanFiveSeats = true

    // test success (seats no carSpecs)
    payload.seats = 5
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)
    payload.seats = 6

    // test success (filter)
    payload.carType = undefined
    payload.gearbox = undefined
    payload.mileage = undefined
    payload.availability = undefined
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    // test failure (no payload)
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(400)

    // test success (mileage)
    payload.mileage = [bookcarsTypes.Mileage.Unlimited]
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)

    // test success (mileage)
    payload.mileage = [bookcarsTypes.Mileage.Limited]
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    // test success (no mileage)
    payload.mileage = []
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)

    // test success (deposit)
    payload.mileage = [bookcarsTypes.Mileage.Limited]
    payload.deposit = 12000
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    // test success (availability)
    payload.availability = [bookcarsTypes.Availablity.Available]
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    // test success (availability)
    payload.availability = [bookcarsTypes.Availablity.Unavailable]
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)

    // test success (no availability)
    payload.availability = []
    res = await request(app)
      .post(`/api/cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)

    await testHelper.signout(token)
  })
})

describe('POST /api/booking-cars/:page/:size', () => {
  it('should return booking cars', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success
    const payload: bookcarsTypes.GetBookingCarsPayload = {
      supplier: SUPPLIER2_ID,
      pickupLocation: LOCATION2_ID,
    }
    let res = await request(app)
      .post(`/api/booking-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body.length).toBeGreaterThan(0)

    // test failure (wrong page)
    res = await request(app)
      .post(`/api/booking-cars/unknown/${testHelper.SIZE}`)
      .set(env.X_ACCESS_TOKEN, token)
      .send(payload)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })
})

describe('POST /api/frontend-cars/:page/:size', () => {
  it('should return frontend cars', async () => {
    // test success (full filter)
    const payload: bookcarsTypes.GetCarsPayload = {
      suppliers: [SUPPLIER2_ID],
      pickupLocation: LOCATION2_ID,
      carType: [bookcarsTypes.CarType.Diesel, bookcarsTypes.CarType.Gasoline],
      gearbox: [bookcarsTypes.GearboxType.Manual, bookcarsTypes.GearboxType.Automatic],
      mileage: [bookcarsTypes.Mileage.Limited, bookcarsTypes.Mileage.Unlimited],
      deposit: -1,
      ranges: [
        bookcarsTypes.CarRange.Mini,
        bookcarsTypes.CarRange.Midi,
        bookcarsTypes.CarRange.Maxi,
        bookcarsTypes.CarRange.Scooter,
      ],
      multimedia: [
        bookcarsTypes.CarMultimedia.AndroidAuto,
      ],
      rating: 4,
      seats: 6,
      carSpecs: {
        aircon: true,
        moreThanFiveSeats: true,
        moreThanFourDoors: true,
      },
      fuelPolicy: [bookcarsTypes.FuelPolicy.LikeForLike],
      from: new Date(2024, 0, 1),
      to: new Date(2024, 1, 1),
    }
    let res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    payload.includeAlreadyBookedCars = true
    payload.includeComingSoonCars = true
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)
    payload.includeAlreadyBookedCars = false
    payload.includeComingSoonCars = false

    // test success (filter)
    payload.rating = undefined
    payload.ranges = undefined
    payload.multimedia = undefined
    payload.fuelPolicy = undefined
    payload.carSpecs!.aircon = undefined
    payload.carSpecs!.moreThanFourDoors = undefined
    payload.carSpecs!.moreThanFiveSeats = undefined
    payload.seats = -1
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)
    payload.rating = 4
    payload.ranges = [
      bookcarsTypes.CarRange.Mini,
      bookcarsTypes.CarRange.Midi,
      bookcarsTypes.CarRange.Maxi,
      bookcarsTypes.CarRange.Scooter,
    ]
    payload.multimedia = [bookcarsTypes.CarMultimedia.AndroidAuto]
    payload.fuelPolicy = [bookcarsTypes.FuelPolicy.LikeForLike]

    // test success (no seats no carSpecs)
    payload.seats = undefined
    payload.carSpecs = undefined
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)
    payload.carSpecs = {}
    payload.carSpecs.aircon = true
    payload.carSpecs.moreThanFourDoors = true
    payload.carSpecs.moreThanFiveSeats = true

    // test success (seats no carSpecs)
    payload.seats = 5
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)
    payload.seats = 6

    // test success (no mileage)
    payload.mileage = undefined
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    // test failure (from missing)
    payload.from = undefined
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(400)
    payload.from = new Date(2024, 0, 1)

    // test failure (to missing)
    payload.to = undefined
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(400)
    payload.to = new Date(2024, 1, 1)

    // test failure (no payload)
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
    expect(res.statusCode).toBe(400)

    // test success (mileage)
    payload.mileage = [bookcarsTypes.Mileage.Unlimited]
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)

    // test success (mileage)
    payload.mileage = [bookcarsTypes.Mileage.Limited]
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)

    // test success (no mileage)
    payload.mileage = []
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBe(0)

    // test success (deposit)
    payload.mileage = [bookcarsTypes.Mileage.Limited]
    payload.deposit = 12000
    res = await request(app)
      .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
      .send(payload)
    expect(res.statusCode).toBe(200)
    expect(res.body[0].resultData.length).toBeGreaterThan(0)
  })

  it('should treat booking end dates as exclusive drop-off boundaries', async () => {
    const car = new Car({
      name: 'Dropoff Boundary Test Car',
      supplier: SUPPLIER2_ID,
      minimumAge: 21,
      locations: [LOCATION2_ID],
      dailyPrice: 100,
      deposit: 500,
      available: true,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 0,
      collisionDamageWaiver: 0,
      fullInsurance: 0,
      additionalDriver: 0,
      range: bookcarsTypes.CarRange.Midi,
      blockOnPay: true,
    })
    await car.save()

    const bookingFrom = new Date('2027-10-28T12:00:00.000Z')
    const bookingTo = new Date('2027-10-30T12:00:00.000Z')
    const adjacentSearchTo = new Date('2027-11-02T12:00:00.000Z')
    const overlappingSearchFrom = new Date('2027-10-29T12:00:00.000Z')

    const search = async (from: Date, to: Date) => {
      const res = await request(app)
        .post(`/api/frontend-cars/${testHelper.PAGE}/${testHelper.SIZE}`)
        .send({
          suppliers: [SUPPLIER2_ID],
          pickupLocation: LOCATION2_ID,
          carType: [bookcarsTypes.CarType.Diesel, bookcarsTypes.CarType.Gasoline, bookcarsTypes.CarType.Electric, bookcarsTypes.CarType.Hybrid],
          gearbox: [bookcarsTypes.GearboxType.Manual, bookcarsTypes.GearboxType.Automatic],
          from,
          to,
        })

      expect(res.statusCode).toBe(200)
      return res.body[0].resultData.some(
        (result: { _id: string }) => result._id === car._id.toString(),
      )
    }

    try {
      const booking = new Booking({
        supplier: SUPPLIER2_ID,
        car: car._id,
        driver: testHelper.getUserId(),
        pickupLocation: LOCATION2_ID,
        dropOffLocation: LOCATION2_ID,
        from: bookingFrom,
        to: bookingTo,
        status: bookcarsTypes.BookingStatus.Paid,
        price: 200,
      })
      await booking.save()

      expect(await search(bookingTo, adjacentSearchTo)).toBe(true)
      expect(await search(overlappingSearchFrom, adjacentSearchTo)).toBe(false)

      for (const status of [
        bookcarsTypes.BookingStatus.Paid,
        bookcarsTypes.BookingStatus.Reserved,
        bookcarsTypes.BookingStatus.Deposit,
      ]) {
        booking.status = status
        await booking.save()
        expect(await search(overlappingSearchFrom, adjacentSearchTo)).toBe(false)
      }

      car.blockOnPay = false
      await car.save()
      booking.status = bookcarsTypes.BookingStatus.Paid
      await booking.save()
      expect(await search(overlappingSearchFrom, adjacentSearchTo)).toBe(true)

      car.blockOnPay = true
      await car.save()
      await booking.deleteOne()
      expect(await search(bookingTo, adjacentSearchTo)).toBe(true)
    } finally {
      await Booking.deleteMany({ car: car._id })
      await car.deleteOne()
    }
  })
})

describe('GET /api/check-car/:id', () => {
  it('should check a car', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success (car related not to a booking)
    let res = await request(app)
      .get(`/api/check-car/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(204)

    // test success (car related to a booking)
    const booking = new Booking({
      supplier: SUPPLIER1_ID,
      car: CAR1_ID,
      driver: testHelper.getUserId(),
      pickupLocation: LOCATION1_ID,
      dropOffLocation: LOCATION1_ID,
      from: new Date(2024, 2, 1),
      to: new Date(1990, 2, 4),
      status: bookcarsTypes.BookingStatus.Pending,
      cancellation: true,
      amendments: true,
      theftProtection: false,
      collisionDamageWaiver: false,
      fullInsurance: false,
      price: 312,
      additionalDriver: true,
    })
    await booking.save()
    res = await request(app)
      .get(`/api/check-car/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)
    await Booking.deleteOne({ _id: booking._id })

    // test failure (wrong car id)
    res = await request(app)
      .get('/api/check-car/0')
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })
})

describe('GET /api/validate-license-plate/:licensePlate', () => {
  it('should check a car', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success (valid license plate)
    let res = await request(app)
      .get(`/api/validate-license-plate/${`LP-${nanoid()}`}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)

    // test success (not valid license plate)
    const lp = `LP-${nanoid()}`
    const car = await Car.findById(CAR1_ID)
    car!.licensePlate = lp
    await car?.save()
    res = await request(app)
      .get(`/api/validate-license-plate/${lp}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(204)
    car!.licensePlate = ''
    await car?.save()

    // test failure (simulate DB error)
    const spy = jest.spyOn(Car, 'findOne').mockImplementationOnce(() => {
      throw new Error('DB failure')
    })

    res = await request(app)
      .get(`/api/validate-license-plate/${`LP-${nanoid()}`}`)
      .set(env.X_ACCESS_TOKEN, token)

    expect(res.statusCode).toBe(400)
    expect(res.text).toContain('DB') // or the localized DB_ERROR message

    // restore original function
    spy.mockRestore()

    await testHelper.signout(token)
  })
})

describe('GET /api/validate-license-plate/:id/:licensePlate', () => {
  it('should check a car', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success (valid license plate for update)
    let res = await request(app)
      .get(`/api/validate-license-plate/${CAR1_ID}/${`LP-${nanoid()}`}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)

    // test success (not valid license plate for update)
    const lp = `LP-${nanoid()}`
    const car = await Car.findById(CAR2_ID)
    car!.licensePlate = lp
    await car?.save()
    res = await request(app)
      .get(`/api/validate-license-plate/${CAR1_ID}/${lp}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(204)
    car!.licensePlate = ''
    await car?.save()

    // test failure (simulate DB error)
    const spy = jest.spyOn(Car, 'findOne').mockImplementationOnce(() => {
      throw new Error('DB failure')
    })

    res = await request(app)
      .get(`/api/validate-license-plate/${CAR1_ID}/${`LP-${nanoid()}`}`)
      .set(env.X_ACCESS_TOKEN, token)

    expect(res.statusCode).toBe(400)
    expect(res.text).toContain('DB') // or the localized DB_ERROR message

    // restore original function
    spy.mockRestore()

    await testHelper.signout(token)
  })
})

describe('DELETE /api/delete-car/:id', () => {
  it('should delete a car', async () => {
    const token = await testHelper.signinAsAdmin()

    // test success
    let res = await request(app)
      .delete(`/api/delete-car/${CAR1_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)

    // test success (date based prices)
    let car = await Car.findById(CAR2_ID)
    let dbps = await DateBasedPrice.find({ _id: { $in: car?.dateBasedPrices } })
    expect(dbps.length).toBe(3)
    res = await request(app)
      .delete(`/api/delete-car/${CAR2_ID}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)
    dbps = await DateBasedPrice.find({ _id: { $in: car?.dateBasedPrices } })
    expect(dbps.length).toBe(0)

    // test success (no image)
    car = new Car({
      name: 'BMW X1',
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [testHelper.GetRandromObjectId()],
      dailyPrice: 78,
      deposit: 95,
      available: false,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: '',
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 9,
      collisionDamageWaiver: 12,
      fullInsurance: 20,
      additionalDriver: 20,
      range: bookcarsTypes.CarRange.Midi,
    })
    await car.save()
    res = await request(app)
      .delete(`/api/delete-car/${car._id.toString()}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)

    // test success (image not found)
    car = new Car({
      name: 'BMW X1',
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [testHelper.GetRandromObjectId()],
      dailyPrice: 78,
      deposit: 950,
      available: false,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: `${nanoid()}.jpg`,
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 9,
      collisionDamageWaiver: 12,
      fullInsurance: 20,
      additionalDriver: 20,
      range: bookcarsTypes.CarRange.Midi,
    })
    await car.save()
    res = await request(app)
      .delete(`/api/delete-car/${car._id.toString()}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)

    // test success (car not found)
    res = await request(app)
      .delete(`/api/delete-car/${testHelper.GetRandromObjectIdAsString()}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(204)

    // test failure (wrong car id)
    res = await request(app)
      .delete('/api/delete-car/0')
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(400)

    await testHelper.signout(token)
  })
})

describe('Car file validation and path traversal security', () => {
  it('should reject path traversal and invalid image extensions on car creation', async () => {
    const token = await testHelper.signinAsAdmin()
    const basePayload: bookcarsTypes.CreateCarPayload = {
      loggedUser: SUPPLIER1_ID,
      name: 'Security Test Car',
      licensePlate: `SEC-${nanoid(6)}`,
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [LOCATION1_ID],
      dailyPrice: 70,
      discountedDailyPrice: null,
      hourlyPrice: null,
      discountedHourlyPrice: null,
      biWeeklyPrice: null,
      discountedBiWeeklyPrice: null,
      weeklyPrice: null,
      discountedWeeklyPrice: null,
      monthlyPrice: null,
      discountedMonthlyPrice: null,
      deposit: 500,
      available: true,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: '../secret.jpg',
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 0,
      collisionDamageWaiver: 0,
      fullInsurance: 0,
      additionalDriver: 0,
      range: bookcarsTypes.CarRange.Midi,
      multimedia: [],
      rating: 4,
      isDateBasedPrice: false,
      dateBasedPrices: [],
    }

    // directory traversal attempt
    let res = await request(app)
      .post('/api/create-car')
      .set(env.X_ACCESS_TOKEN, token)
      .send(basePayload)
    expect(res.statusCode).toBe(400)

    // disallowed file extension that actually exists in CDN_TEMP_CARS
    const badFile = `bad-${nanoid(6)}.txt`
    const badFilePath = path.join(env.CDN_TEMP_CARS, badFile)
    await asyncFs.writeFile(badFilePath, 'not an image')
    try {
      res = await request(app)
        .post('/api/create-car')
        .set(env.X_ACCESS_TOKEN, token)
        .send({ ...basePayload, image: badFile })
      expect(res.statusCode).toBe(400)
    } finally {
      if (await helper.pathExists(badFilePath)) {
        await asyncFs.unlink(badFilePath)
      }
    }

    await testHelper.signout(token)
  })

  it('should reject disallowed extensions on create-car-image and update-car-image', async () => {
    const token = await testHelper.signinAsAdmin()
    const badFile = path.join(env.CDN_TEMP_CARS, `bad-${nanoid(6)}.txt`)
    await asyncFs.writeFile(badFile, 'not an image')

    const car = new Car({
      name: 'Extension Guard Car',
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [LOCATION1_ID],
      dailyPrice: 70,
      deposit: 500,
      available: true,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: '',
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 0,
      collisionDamageWaiver: 0,
      fullInsurance: 0,
      additionalDriver: 0,
      range: bookcarsTypes.CarRange.Midi,
    })
    await car.save()

    try {
      let res = await request(app)
        .post('/api/create-car-image')
        .set(env.X_ACCESS_TOKEN, token)
        .attach('image', badFile)
      expect(res.statusCode).toBe(400)

      res = await request(app)
        .post(`/api/update-car-image/${car._id.toString()}`)
        .set(env.X_ACCESS_TOKEN, token)
        .attach('image', badFile)
      expect(res.statusCode).toBe(400)
    } finally {
      await car.deleteOne()
      if (await helper.pathExists(badFile)) {
        await asyncFs.unlink(badFile)
      }
      await testHelper.signout(token)
    }
  })

  it('should block traversal and unsafe stored image paths on delete', async () => {
    const token = await testHelper.signinAsAdmin()

    // traversal on delete-temp-car-image
    let res = await request(app)
      .post('/api/delete-temp-car-image/..%2Fsecret.jpg')
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(403)

    // safeUnlink blocks traversal when deleting a car with an unsafe stored image filename
    const car = new Car({
      name: 'Unsafe Image Car',
      supplier: SUPPLIER1_ID,
      minimumAge: 21,
      locations: [LOCATION1_ID],
      dailyPrice: 70,
      deposit: 500,
      available: true,
      type: bookcarsTypes.CarType.Diesel,
      gearbox: bookcarsTypes.GearboxType.Automatic,
      aircon: true,
      image: '../outside.jpg',
      seats: 5,
      doors: 4,
      fuelPolicy: bookcarsTypes.FuelPolicy.FreeTank,
      mileage: -1,
      cancellation: 0,
      amendments: 0,
      theftProtection: 0,
      collisionDamageWaiver: 0,
      fullInsurance: 0,
      additionalDriver: 0,
      range: bookcarsTypes.CarRange.Midi,
    })
    await car.save()

    res = await request(app)
      .delete(`/api/delete-car/${car._id.toString()}`)
      .set(env.X_ACCESS_TOKEN, token)
    expect(res.statusCode).toBe(200)
    expect(await Car.findById(car._id)).toBeNull()

    await testHelper.signout(token)
  })
})
