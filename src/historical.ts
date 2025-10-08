import type { OrderBookSnapshot } from './types'
import { logger } from './logger.js'

export interface HistoricalDataRequest {
    exchange: string
    symbol: string
    startDate: Date
    endDate: Date
}

export class HistoricalDataService {
    async fetchCoinbaseHistorical(symbol: string, startDate: Date, endDate: Date): Promise<OrderBookSnapshot[]> {
        // coinbase provides candle data but not historical order book snapshots
        // so can simulate order book from candle data with synthetic depth
        try {
            const start = Math.floor(startDate.getTime() / 1000)
            const end = Math.floor(endDate.getTime() / 1000)
            const granularity = 60 // change? idk
            
            const url = `https://api.exchange.coinbase.com/products/${symbol}/candles?start=${start}&end=${end}&granularity=${granularity}`
            const response = await fetch(url)
            const candles = await response.json()
            
            if (!Array.isArray(candles)) {
                logger.error('invalid historical data format', candles)
                return []
            }
            
            // [timestamp, low, high, open, close, volume]
            const snapshots: OrderBookSnapshot[] = candles.map((candle: any[]) => {
                const [timestamp, low, high, , close, volume] = candle
                const mid = close
                const spread = (high - low) / 2
                
                const bids = this.generateSyntheticDepth(mid - spread / 2, volume / 2, 'bid')
                const asks = this.generateSyntheticDepth(mid + spread / 2, volume / 2, 'ask')
                
                return {
                    bids,
                    asks,
                    timestamp: timestamp * 1000
                }
            })
            
            logger.info(`loaded ${snapshots.length} historical snapshots`)
            return snapshots.reverse() // oldest first
            
        } catch (error) {
            logger.error('failed to fetch historical data', error)
            return []
        }
    }
    
    generateSyntheticDepth(basePrice: number, baseVolume: number, side: 'bid' | 'ask'): any[] {
        const levels = 20
        const depth = []
        
        for (let i = 0; i < levels; i++) {
            const offset = side === 'bid' ? -i * 0.1 : i * 0.1
            const price = basePrice * (1 + offset / 100)
            const quantity = baseVolume * Math.exp(-i * 0.3) * (0.5 + Math.random() * 0.5)
            
            depth.push({
                price: parseFloat(price.toFixed(2)),
                quantity: parseFloat(quantity.toFixed(4))
            })
        }
        
        return depth
    }
    
    async fetchHistoricalRange(
        exchange: string,
        symbol: string,
        range: 'hour' | 'day' | 'week' | 'custom',
        customStart?: Date,
        customEnd?: Date
    ): Promise<OrderBookSnapshot[]> {
        const now = new Date()
        let startDate: Date
        let endDate: Date = now
        
        switch (range) {
            case 'hour':
                startDate = new Date(now.getTime() - 60 * 60 * 1000)
                break
            case 'day':
                startDate = new Date(now.getTime() - 24 * 60 * 60 * 1000)
                break
            case 'week':
                startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
                break
            case 'custom':
                if (!customStart || !customEnd) {
                    logger.error('custom range requires start and end dates')
                    return []
                }
                startDate = customStart
                endDate = customEnd
                break
            default:
                startDate = new Date(now.getTime() - 60 * 60 * 1000)
        }
        
        if (exchange === 'coinbase') {
            return await this.fetchCoinbaseHistorical(symbol, startDate, endDate)
        }
        
        // add kraken/binance support later
        logger.warn(`historical data not yet supported for ${exchange}`)
        return []
    }
}
