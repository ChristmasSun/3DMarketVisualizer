import type { OrderBookSnapshot, OrderBookLevel, Trade } from './types'
import { logger } from './logger.js'

type EventCallback = (data: any) => void

export type Exchange = 'coinbase' | 'kraken' | 'binance_us'

export interface ExchangeAdapter {
    symbol: string
    exchange: Exchange
    connect(): Promise<void>
    disconnect(): void
    on(event: string, callback: EventCallback): void
    fetchOrderBook(): Promise<void>
    fetchTrades?(): Promise<Trade[]>
}

export class CoinbaseAdapter implements ExchangeAdapter {
    symbol: string
    exchange: Exchange = 'coinbase'
    orderBook: OrderBookSnapshot
    listeners: Record<string, EventCallback[]>
    depthLevels: number
    pollInterval: number | null
    lastTradeId: string | null
    
    constructor(symbol: string) {
        this.symbol = symbol.toUpperCase()
        this.orderBook = { bids: [], asks: [] }
        this.listeners = {}
        this.depthLevels = 20
        this.pollInterval = null
        this.lastTradeId = null
    }
    
    async connect(): Promise<void> {
        await this.fetchOrderBook()
        
        this.pollInterval = window.setInterval(async () => {
            await this.fetchOrderBook()
            if (this.fetchTrades) {
                const trades = await this.fetchTrades()
                if (trades.length > 0) {
                    this.emit('trades', trades)
                }
            }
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
            try { logger.error('coinbase fetch error', error) } catch (e) {}
        }
    }
    
    async fetchTrades(): Promise<Trade[]> {
        try {
            const response = await fetch(`https://api.exchange.coinbase.com/products/${this.symbol}/trades?limit=50`)
            const data = await response.json()
            
            if (!Array.isArray(data)) return []
            
            const trades: Trade[] = data.map((t: any) => ({
                id: t.trade_id.toString(),
                side: t.side,
                price: parseFloat(t.price),
                size: parseFloat(t.size),
                time: t.time
            }))
            // filter for new trades only
            if (this.lastTradeId) {
                const lastIndex = trades.findIndex(t => t.id === this.lastTradeId)
                if (lastIndex > 0) {
                    const newTrades = trades.slice(0, lastIndex)
                    if (newTrades.length > 0) {
                        this.lastTradeId = newTrades[0].id
                        return newTrades
                    }
                }
                return []
            } else {
                if (trades.length > 0) {
                    this.lastTradeId = trades[0].id
                }
                return trades
            }
        } catch (error) {
            try { logger.error('coinbase trades fetch error', error) } catch (e) {}
            return []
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

export class KrakenAdapter implements ExchangeAdapter {
    symbol: string
    exchange: Exchange = 'kraken'
    orderBook: OrderBookSnapshot
    listeners: Record<string, EventCallback[]>
    depthLevels: number
    pollInterval: number | null
    krakenPair: string
    
    constructor(symbol: string) {
        this.symbol = symbol.toUpperCase()
        this.krakenPair = this.convertToKrakenPair(symbol)
        this.orderBook = { bids: [], asks: [] }
        this.listeners = {}
        this.depthLevels = 20
        this.pollInterval = null
    }
    
    convertToKrakenPair(symbol: string): string {
        // convert btc-usd to XBTUSD format
        const [base, quote] = symbol.split('-')
        const baseMap: Record<string, string> = {
            'BTC': 'XBT',
            'ETH': 'ETH',
            'SOL': 'SOL',
            'AVAX': 'AVAX'
        }
        const quoteMap: Record<string, string> = {
            'USD': 'USD',
            'USDT': 'USDT'
        }
        return (baseMap[base] || base) + (quoteMap[quote] || quote)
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
            const response = await fetch(`https://api.kraken.com/0/public/Depth?pair=${this.krakenPair}&count=${this.depthLevels}`)
            const data = await response.json()
            
            if (data.error && data.error.length > 0) {
                try { logger.error('kraken api error', data.error) } catch (e) {}
                return
            }
            
            const pairKey = Object.keys(data.result)[0]
            const orderBookData = data.result[pairKey]
            
            if (orderBookData && orderBookData.bids && orderBookData.asks) {
                this.orderBook.bids = orderBookData.bids.slice(0, this.depthLevels).map(([price, quantity]: [string, string]): OrderBookLevel => ({
                    price: parseFloat(price),
                    quantity: parseFloat(quantity)
                }))
                
                this.orderBook.asks = orderBookData.asks.slice(0, this.depthLevels).map(([price, quantity]: [string, string]): OrderBookLevel => ({
                    price: parseFloat(price),
                    quantity: parseFloat(quantity)
                }))
                
                this.emit('update', this.orderBook)
            }
        } catch (error) {
            try { logger.error('kraken fetch error', error) } catch (e) {}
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

export class BinanceUSAdapter implements ExchangeAdapter {
    symbol: string
    exchange: Exchange = 'binance_us'
    orderBook: OrderBookSnapshot
    listeners: Record<string, EventCallback[]>
    depthLevels: number
    pollInterval: number | null
    lastTradeId: number | null
    ws: WebSocket | null
    symbolLower: string
    lastUpdateId: number | null
    reconnectBackoff: number
    heartbeatIntervalId: number | null
    reconnectTimerId: number | null
    stopped: boolean

    constructor(symbol: string) {
        // Binance.US = BTCUSD or BTCUSDT
        this.symbol = symbol.replace('-', '').toUpperCase()
        this.symbolLower = this.symbol.toLowerCase()
        this.orderBook = { bids: [], asks: [] }
        this.listeners = {}
        this.depthLevels = 1000
        this.pollInterval = null
        this.lastTradeId = null
        this.lastUpdateId = null
        this.ws = null
        this.reconnectBackoff = 1000
        this.reconnectTimerId = null
        this.stopped = false
        this.heartbeatIntervalId = null
    }

    async connect(): Promise<void> {
        await this.bootstrapSnapshot()
        this.connectWS()
        this.emit('connected', null)
    }

    async bootstrapSnapshot(): Promise<void> {
        try {
            const resp = await fetch(`https://api.binance.us/api/v3/depth?symbol=${this.symbol}&limit=${this.depthLevels}`)
            const data = await resp.json()
            if (data && data.bids && data.asks && typeof data.lastUpdateId === 'number') {
                this.lastUpdateId = data.lastUpdateId
                this.orderBook.bids = data.bids.map(([price, qty]: any): OrderBookLevel => ({ price: parseFloat(price), quantity: parseFloat(qty) }))
                this.orderBook.asks = data.asks.map(([price, qty]: any): OrderBookLevel => ({ price: parseFloat(price), quantity: parseFloat(qty) }))
                this.emit('update', this.orderBook)
            }
        } catch (e) {
            try { logger.error('binance.us snapshot error', e) } catch (err) {}
        }
    }

    connectWS(): void {
    if (this.stopped) return
    const url = `wss://stream.binance.us:9443/stream?streams=${this.symbolLower}@depth/${this.symbolLower}@trade`
        try {
            this.ws = new WebSocket(url)
        } catch (e) {
            try { logger.error('binance.us ws init error', e) } catch (err) {}
            this.scheduleReconnect()
            return
        }

        this.ws.onopen = () => {
            this.reconnectBackoff = 1000
            logger.info(`binance.us ws connected ${this.symbol}`)
        }

        this.ws.onmessage = (ev) => {
            try {
                const msg = JSON.parse(ev.data as string)
                // combined stream wraps payload in { stream, data }
                const payload = msg.data || msg

                if (!payload || !payload.e) return

                if (payload.e === 'depthUpdate') {
                    this.handleDepthUpdate(payload)
                } else if (payload.e === 'trade') {
                    this.handleTrade(payload)
                }
            } catch (err) {
                try { logger.error('binance.us ws parse error', err) } catch (e) {}
            }
        }

        this.ws.onclose = () => {
            try { logger.warn('binance.us ws closed, reconnecting') } catch (e) {}
            this.scheduleReconnect()
        }

        this.ws.onerror = (err) => {
            try { logger.error('binance.us ws error', err) } catch (e) {}
            // websocket will trigger onclose which will reconnect
        }
    }

    scheduleReconnect(): void {
        // clear existing ws and heartbeat
        if (this.ws) {
            try { this.ws.close() } catch (e) {}
            this.ws = null
        }
        if (this.heartbeatIntervalId != null) {
            clearInterval(this.heartbeatIntervalId)
            this.heartbeatIntervalId = null
        }

        // don't schedule reconnect if stopped (explicit disconnect)
        if (this.stopped) return

        // avoid scheduling multiple timers
        if (this.reconnectTimerId != null) return

        const delay = Math.min(this.reconnectBackoff, 60000)
        this.reconnectTimerId = window.setTimeout(() => {
            this.reconnectTimerId = null
            this.reconnectBackoff = Math.min(this.reconnectBackoff * 2, 60000)
            if (!this.stopped) {
                this.bootstrapSnapshot().then(() => this.connectWS())
            }
        }, delay)
    }

    handleDepthUpdate(payload: any): void {
        // payload: { e:'depthUpdate', E, s, U, u, b:[ [price, qty] ], a:[ [price, qty] ] }
        const U = payload.U
        const u = payload.u
        if (this.lastUpdateId == null) {
            // not bootstrapped yet, ignore
            return
        }

        if (u <= this.lastUpdateId) return

        if (U <= this.lastUpdateId + 1 && u >= this.lastUpdateId + 1) {
            // apply deltas
            const applyDeltas = (side: 'b' | 'a') => {
                const deltas = payload[side === 'b' ? 'b' : 'a'] || []
                deltas.forEach((d: any) => {
                    const price = parseFloat(d[0])
                    const qty = parseFloat(d[1])
                    const levels = side === 'b' ? this.orderBook.bids : this.orderBook.asks

                    const idx = levels.findIndex(l => l.price === price)
                    if (qty === 0) {
                        if (idx >= 0) levels.splice(idx, 1)
                    } else {
                        if (idx >= 0) {
                            levels[idx].quantity = qty
                        } else {
                            levels.push({ price, quantity: qty })
                        }
                    }
                })
            }

            applyDeltas('b')
            applyDeltas('a')

            // normalize sort
            this.orderBook.bids.sort((x, y) => y.price - x.price)
            this.orderBook.asks.sort((x, y) => x.price - y.price)

            this.lastUpdateId = u
            this.emit('update', this.orderBook)
        } else {
            // missed updates, re-bootstrap
            this.bootstrapSnapshot()
        }
    }

    handleTrade(payload: any): void {
        // payload: { e:'trade', E, s, t, p, q, T, m, M }
        try {
            const trade: Trade = {
                id: (payload.t || payload.a || Date.now()).toString(),
                side: payload.m ? 'sell' : 'buy',
                price: parseFloat(payload.p),
                size: parseFloat(payload.q),
                time: new Date(payload.T || Date.now()).toISOString()
            }
            this.emit('trades', [trade])
        } catch (e) {
            try { logger.error('binance.us trade parse error', e) } catch (err) {}
        }
    }

    async fetchOrderBook(): Promise<void> {
        // kept for compatibility but not used in websocket mode
        return this.bootstrapSnapshot()
    }

    disconnect(): void {
        // mark stopped to prevent reconnect scheduling
        this.stopped = true

        if (this.ws) {
            try { this.ws.close() } catch (e) {}
            this.ws = null
        }
        if (this.heartbeatIntervalId != null) {
            clearInterval(this.heartbeatIntervalId)
            this.heartbeatIntervalId = null
        }
        if (this.reconnectTimerId != null) {
            clearTimeout(this.reconnectTimerId)
            this.reconnectTimerId = null
        }
        this.emit('disconnected', null)
    }

    on(event: string, callback: EventCallback): void {
        if (!this.listeners[event]) this.listeners[event] = []
        this.listeners[event].push(callback)
    }

    emit(event: string, data: any): void {
        if (this.listeners[event]) this.listeners[event].forEach(cb => cb(data))
    }
}

export function createExchange(exchange: Exchange, symbol: string): ExchangeAdapter {
    if (exchange === 'kraken') return new KrakenAdapter(symbol)
    if (exchange === 'binance_us') return new BinanceUSAdapter(symbol)
    return new CoinbaseAdapter(symbol)
}
