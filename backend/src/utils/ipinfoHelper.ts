import { Request } from 'express'
import axios from 'axios'
import * as env from '../config/env.config'
import * as logger from './logger'

const DEFAULT_COUNTRY = env.IPINFO_DEFAULT_COUNTRY

/**
 * Returns client IP/
 *
 * @param {Request} req
 * @returns {string}
 */
export const getClientIp = (req: Request): string => {
  const forwarded = req.headers['x-forwarded-for'] as string
  let ip = ''

  if (forwarded) {
    ip = forwarded.split(',')[0].trim() // First IP in the list (original client IP)
  } else {
    ip = req.socket.remoteAddress || '' // Fallback to remote address
  }

  // Normalize IPv6-mapped IPv4 addresses
  return ip.startsWith('::ffff:') ? ip.substring(7) : ip
}

/**
 * Look up the country of an IP address with ipinfo.io.
 *
 * @async
 * @param {string} ip
 * @returns {Promise<string | undefined>}
 */
const getIpInfoCountry = async (ip: string): Promise<string | undefined> => {
  let ipinfoURI = `https://ipinfo.io/${ip}/json`
  if (env.IPINFO_API_KEY && env.IPINFO_API_KEY !== 'IPINFO_API_KEY') {
    ipinfoURI = `https://ipinfo.io/${ip}/json?token=${env.IPINFO_API_KEY}`
  }
  const response = await axios.get(ipinfoURI)
  return response.data.country
}

/**
 * Look up the country of an IP address with internetdata.io.
 *
 * @async
 * @param {string} ip
 * @returns {Promise<string | undefined>}
 */
const getInternetDataCountry = async (ip: string): Promise<string | undefined> => {
  const headers = env.INTERNETDATA_API_KEY ? { Authorization: `Bearer ${env.INTERNETDATA_API_KEY}` } : {}
  const response = await axios.get(`https://api.internetdata.io/${ip}`, { headers })
  return response.data.location?.country
}

/**
 * Look up the country of an IP address with ip2location.io.
 *
 * @async
 * @param {string} ip
 * @returns {Promise<string | undefined>}
 */
const getIp2LocationCountry = async (ip: string): Promise<string | undefined> => {
  const params: Record<string, string> = { ip }
  if (env.IP2LOCATION_API_KEY) {
    params.key = env.IP2LOCATION_API_KEY
  }
  const response = await axios.get('https://api.ip2location.io/', { params })
  const code = response.data?.country_code
  return code && code !== '-' ? code : undefined
}

/**
 * Return ISO 2 country code from IP.
 *
 * @async
 * @param {string} ip
 * @returns {Promise<string>}
 */
export const getCountryCode = async (ip: string): Promise<string> => {
  try {
    let country: string | undefined
    if (env.IP_GEOLOCATION_PROVIDER === 'internetdata') {
      country = await getInternetDataCountry(ip)
    } else if (env.IP_GEOLOCATION_PROVIDER === 'ip2location') {
      country = await getIp2LocationCountry(ip)
    } else {
      country = await getIpInfoCountry(ip)
    }
    return (country || DEFAULT_COUNTRY).toUpperCase()
  } catch (error) {
    logger.error('Error fetching country code:', error)
    return DEFAULT_COUNTRY
  }
}
