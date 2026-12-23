import 'dotenv/config'
import { jest } from '@jest/globals'
import request from 'supertest'
import * as env from '../src/config/env.config'
import app from '../src/app'
import * as databaseHelper from '../src/utils/databaseHelper'
import * as testHelper from './testHelper'

const ip = '51.91.60.241' // OVH France (Roubaix Data Center)

//
// Connecting and initializing the database before running the test suite
//
beforeAll(async () => {
  testHelper.initializeLogger()

  await databaseHelper.connect(env.DB_URI, false, false)
  await testHelper.initialize()
})

//
// Closing and cleaning the database connection after running the test suite
//
afterAll(async () => {
  await testHelper.close()
  await databaseHelper.close()
})

describe('GET /api/country-code', () => {
  it('should get country from ip', async () => {
    // test without x-forwarded-for
    let res = await request(app)
      .get('/api/country-code')
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe('US')

    // test with x-forwarded-for
    res = await request(app)
      .get('/api/country-code')
      .set('x-forwarded-for', ip)
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe('FR')

    // test with x-forwarded-for IPv6-mapped IPv4 address
    res = await request(app)
      .get('/api/country-code')
      .set('x-forwarded-for', '::ffff:51.91.60.241')
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe('FR')

    // test wrong ip address
    res = await request(app)
      .get('/api/country-code')
      .set('x-forwarded-for', 'wrong ip address')
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe('US')

    // test failure (wrong api key)
    jest.resetModules()

    jest.unstable_mockModule('../src/config/env.config.js', () => ({
      IPINFO_API_KEY: 'xxxxxxxxxxxxxxxxxxxxx',
      IPINFO_DEFAULT_COUNTRY: 'US',
    }))

    await jest.isolateModulesAsync(async () => {
      const ipinfoHelper = await import('../src/utils/ipinfoHelper.js')
      const country = await ipinfoHelper.getCountryCode(ip)
      expect(country).toBe('US')
    })
  })
})

describe('getCountryCode with internetdata as provider', () => {
  // isolateModulesAsync loads ipinfoHelper with its own mocked env
  const getCountryCode = async (address: string, apiKey: string) => {
    let country = ''
    jest.resetModules()
    jest.unstable_mockModule('../src/config/env.config.js', () => ({
      IP_GEOLOCATION_PROVIDER: 'internetdata',
      INTERNETDATA_API_KEY: apiKey,
      IPINFO_DEFAULT_COUNTRY: 'US',
    }))
    await jest.isolateModulesAsync(async () => {
      const ipinfoHelper = await import('../src/utils/ipinfoHelper.js')
      country = await ipinfoHelper.getCountryCode(address)
    })
    return country
  }

  it('should get country from ip without an api key', async () => {
    expect(await getCountryCode(ip, '')).toBe('FR')
  })

  it('should fall back to the default country', async () => {
    // private address, no country in the response
    expect(await getCountryCode('10.0.0.1', '')).toBe('US')
    // wrong ip address
    expect(await getCountryCode('wrong ip address', '')).toBe('US')
    // wrong api key
    expect(await getCountryCode(ip, 'xxxxxxxxxxxxxxxxxxxxx')).toBe('US')
  })
})

describe('getCountryCode with ip2location as provider', () => {
  // isolateModulesAsync loads ipinfoHelper with its own mocked env
  const getCountryCode = async (address: string, apiKey: string) => {
    let country = ''
    jest.resetModules()
    jest.unstable_mockModule('../src/config/env.config.js', () => ({
      IP_GEOLOCATION_PROVIDER: 'ip2location',
      IP2LOCATION_API_KEY: apiKey,
      IPINFO_DEFAULT_COUNTRY: 'US',
    }))
    await jest.isolateModulesAsync(async () => {
      const ipinfoHelper = await import('../src/utils/ipinfoHelper.js')
      country = await ipinfoHelper.getCountryCode(address)
    })
    return country
  }

  it('should get country from ip without an api key', async () => {
    expect(await getCountryCode(ip, '')).toBe('FR')
  })

  it('should fall back to the default country', async () => {
    // private address, no country in the response
    expect(await getCountryCode('10.0.0.1', '')).toBe('US')
    // wrong ip address
    expect(await getCountryCode('wrong ip address', '')).toBe('US')
    // wrong api key
    expect(await getCountryCode(ip, 'xxxxxxxxxxxxxxxxxxxxx')).toBe('US')
  })
})
