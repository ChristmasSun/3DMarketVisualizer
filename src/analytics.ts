import type { OrderBookLevel, MetricValue } from './types'

export class OrderBookAnalytics {
    history: any[]
    maxHistory: number
    metrics: Record<string, MetricValue[]>
    
    constructor() {
        this.history = []
        this.maxHistory = 300
        this.metrics = {
            spread: [],
            imbalance: [],
            depth: [],
            volatility: []
        }
    }
    
    update(bids: OrderBookLevel[], asks: OrderBookLevel[]): void {
        if (!bids?.length || !asks?.length) return
        
        const snapshot = {
            timestamp: Date.now(),
            bids: [...bids],
            asks: [...asks]
        }
        
        this.history.push(snapshot)
        if (this.history.length > this.maxHistory) {
            this.history.shift()
        }
        
        this.calculateMetrics(snapshot)
    }
    
    calculateMetrics(snapshot: any): void {
        const spread = this.calculateSpread(snapshot)
        const imbalance = this.calculateImbalance(snapshot)
        const depth = this.calculateDepth(snapshot)
        const volatility = this.calculateVolatility()
        
        this.metrics.spread.push({ time: snapshot.timestamp, value: spread })
        this.metrics.imbalance.push({ time: snapshot.timestamp, value: imbalance })
        this.metrics.depth.push({ time: snapshot.timestamp, value: depth })
        this.metrics.volatility.push({ time: snapshot.timestamp, value: volatility })
        
        Object.keys(this.metrics).forEach(key => {
            if (this.metrics[key].length > this.maxHistory) {
                this.metrics[key].shift()
            }
        })
    }
    
    calculateSpread(snapshot: any): any {
        const bestBid = snapshot.bids[0]?.price || 0
        const bestAsk = snapshot.asks[0]?.price || 0
        
        if (!bestBid || !bestAsk) return 0
        
        const spread = bestAsk - bestBid
        const midPrice = (bestBid + bestAsk) / 2
        const bps = (spread / midPrice) * 10000
        
        return {
            absolute: spread,
            bps: bps,
            percentage: (spread / midPrice) * 100
        }
    }
    
    calculateImbalance(snapshot: any): number {
        const bidVolume = snapshot.bids.reduce((sum: number, b: OrderBookLevel) => sum + b.quantity, 0)
        const askVolume = snapshot.asks.reduce((sum: number, a: OrderBookLevel) => sum + a.quantity, 0)
        
        if (bidVolume + askVolume === 0) return 0
        
        return (bidVolume - askVolume) / (bidVolume + askVolume)
    }
    
    calculateDepth(snapshot: any, percentageFromMid = 0.1): any {
        const bestBid = snapshot.bids[0]?.price || 0
        const bestAsk = snapshot.asks[0]?.price || 0
        const midPrice = (bestBid + bestAsk) / 2
        
        const threshold = midPrice * (percentageFromMid / 100)
        
        const bidDepth = snapshot.bids
            .filter((b: OrderBookLevel) => b.price >= midPrice - threshold)
            .reduce((sum: number, b: OrderBookLevel) => sum + b.quantity * b.price, 0)
        const askDepth = snapshot.asks
            .filter((a: OrderBookLevel) => a.price <= midPrice + threshold)
            .reduce((sum: number, a: OrderBookLevel) => sum + a.quantity * a.price, 0)
        
        return {
            bid: bidDepth,
            ask: askDepth,
            total: bidDepth + askDepth
        }
    }
    
    calculateVolatility() {
        if (this.history.length < 10) return 0
        
        const recentPrices = this.history.slice(-30).map(s => {
            const bid = s.bids[0]?.price || 0
            const ask = s.asks[0]?.price || 0
            return (bid + ask) / 2
        })
        
        const returns = []
        for (let i = 1; i < recentPrices.length; i++) {
            if (recentPrices[i - 1] !== 0) {
                returns.push((recentPrices[i] - recentPrices[i - 1]) / recentPrices[i - 1])
            }
        }
        
        if (returns.length === 0) return 0
        
        const mean = returns.reduce((a, b) => a + b, 0) / returns.length
        const variance = returns.reduce((sum, r) => sum + Math.pow(r - mean, 2), 0) / returns.length
        
        return Math.sqrt(variance) * Math.sqrt(252 * 24 * 60)
    }
    
    detectSpoofing(threshold = 5) {
        if (this.history.length < 10) return []
        
        const spoofingEvents = []
        const recentSnapshots = this.history.slice(-10)
        
        for (let level = 0; level < 5; level++) {
            const bidSizes = recentSnapshots.map(s => s.bids[level]?.quantity || 0)
            const askSizes = recentSnapshots.map(s => s.asks[level]?.quantity || 0)
            
            const bidChanges = this.detectRapidChanges(bidSizes, threshold)
            const askChanges = this.detectRapidChanges(askSizes, threshold)
            
            if (bidChanges > 0) {
                spoofingEvents.push({
                    side: 'bid',
                    level: level,
                    severity: bidChanges,
                    timestamp: Date.now()
                })
            }
            
            if (askChanges > 0) {
                spoofingEvents.push({
                    side: 'ask',
                    level: level,
                    severity: askChanges,
                    timestamp: Date.now()
                })
            }
        }
        
        return spoofingEvents
    }
    
    detectRapidChanges(values: number[], threshold: number): number {
        let changes = 0
        for (let i = 1; i < values.length; i++) {
            if (values[i - 1] > 0 && values[i] === 0) {
                changes++
            }
            if (values[i - 1] === 0 && values[i] > 0) {
                changes++
            }
        }
        return changes >= threshold ? changes : 0
    }
    
    getLiquidityScore() {
        if (this.history.length === 0) return 0
        
        const latest = this.history[this.history.length - 1]
        const spread = this.calculateSpread(latest)
        const depth = this.calculateDepth(latest, 0.1)
        
        const spreadScore = Math.max(0, 100 - spread.bps * 10)
        const depthScore = Math.min(100, (depth.total / 1000000) * 100)
        
        return (spreadScore * 0.4 + depthScore * 0.6)
    }
    
    getPriceImpact(side: string, quantity: number): number {
        if (this.history.length === 0) return 0
        
        const latest = this.history[this.history.length - 1]
        const orders = side === 'buy' ? latest.asks : latest.bids
        
        let remainingQty = quantity
        let totalCost = 0
        let avgPrice = 0
        
        for (const order of orders) {
            const fillQty = Math.min(remainingQty, order.quantity)
            totalCost += fillQty * order.price
            remainingQty -= fillQty
            
            if (remainingQty <= 0) break
        }
        
        if (quantity > 0) {
            avgPrice = totalCost / (quantity - remainingQty)
        }
        
        const midPrice = (latest.bids[0]?.price + latest.asks[0]?.price) / 2
        return ((avgPrice - midPrice) / midPrice) * 100
    }
    
    exportData() {
        const csv = ['timestamp,best_bid,best_ask,spread_bps,imbalance,bid_volume,ask_volume']
        
        this.history.forEach((snapshot: any) => {
            const bestBid = snapshot.bids[0]?.price || 0
            const bestAsk = snapshot.asks[0]?.price || 0
            const spread = this.calculateSpread(snapshot)
            const imbalance = this.calculateImbalance(snapshot)
            const bidVol = snapshot.bids.reduce((s: number, b: OrderBookLevel) => s + b.quantity, 0)
            const askVol = snapshot.asks.reduce((s: number, a: OrderBookLevel) => s + a.quantity, 0)
            csv.push(`${snapshot.timestamp},${bestBid},${bestAsk},${spread.bps},${imbalance},${bidVol},${askVol}`)
        })
        
        return csv.join('\n')
    }
    
    getMetricsSummary() {
        if (this.metrics.spread.length === 0) {
            return {
                avgSpread: 0,
                avgImbalance: 0,
                avgDepth: 0,
                volatility: 0,
                liquidityScore: 0
            }
        }
        
        const avgSpread = this.metrics.spread.reduce((s, m) => s + (m.value?.bps || 0), 0) / this.metrics.spread.length
        const avgImbalance = this.metrics.imbalance.reduce((s, m) => s + m.value, 0) / this.metrics.imbalance.length
        const avgDepth = this.metrics.depth.reduce((s, m) => s + (m.value?.total || 0), 0) / this.metrics.depth.length
        const latestVol = this.metrics.volatility[this.metrics.volatility.length - 1]?.value || 0
        
        return {
            avgSpread: avgSpread.toFixed(2),
            avgImbalance: (avgImbalance * 100).toFixed(2),
            avgDepth: avgDepth.toFixed(0),
            volatility: (latestVol * 100).toFixed(2),
            liquidityScore: this.getLiquidityScore().toFixed(1)
        }
    }
}
