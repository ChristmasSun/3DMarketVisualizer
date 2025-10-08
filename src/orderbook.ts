import type { OrderBookSnapshot, OrderBookLevel } from './types'
import { logger } from './logger.js'

type EventCallback = (data: any) => void

export class CoinbaseOrderBook {
    symbol: string
    ws: WebSocket | null
    orderBook: OrderBookSnapshot
    listeners: Record<string, EventCallback[]>
    depthLevels: number
    lastFetch: number
    pollInterval: number | null
    
    constructor(symbol: string) {
        this.symbol = symbol.toUpperCase()
        this.ws = null
        this.orderBook = { bids: [], asks: [] }
        this.listeners = {}
        this.depthLevels = 20
        this.lastFetch = 0
        this.pollInterval = null
    }
    
    async connect(): Promise<void> {
        await this.fetchOrderBook()
        
        this.pollInterval = window.setInterval(async () => {
            await this.fetchOrderBook()
        }, 1000)
        
        this.emit('connected', null)
    }
    
    async fetchOrderBook(): Promise<void> {
        try {
            const response = await fetch(`https://api.exchange.coinbase.com/products/${this.symbol}/book?level=2`)
            const data = await response.json()
            
            if (data.bids && data.asks) {
                this.orderBook.bids = data.bids.slice(0, this.depthLevels).map(([price, quantity]: [string, string]): OrderBookLevel => ({
                    price: parseFloat(price),
                    quantity: parseFloat(quantity)
                }))
                
                this.orderBook.asks = data.asks.slice(0, this.depthLevels).map(([price, quantity]: [string, string]): OrderBookLevel => ({
                    price: parseFloat(price),
                    quantity: parseFloat(quantity)
                }))
                
                this.emit('update', this.orderBook)
            }
        } catch (error) {
            try { logger.error('fetch error', error) } catch (e) {}
        }
    }
    
    disconnect(): void {
        if (this.pollInterval) {
            clearInterval(this.pollInterval)
            this.pollInterval = null
        }
        this.emit('disconnected', null)
    }
    
    on(event: string, callback: EventCallback): void {
        if (!this.listeners[event]) {
            this.listeners[event] = []
        }
        this.listeners[event].push(callback)
    }
    
    emit(event: string, data: any): void {
        if (this.listeners[event]) {
            this.listeners[event].forEach(callback => callback(data))
        }
    }
}
