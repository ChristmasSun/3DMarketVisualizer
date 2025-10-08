import type { OrderBookSnapshot } from './types'

export interface MLFeatures {
    timestamp: number
    midPrice: number
    // book features
    imbalance: number
    depthImbalance5: number
    depthImbalance10: number
    spreadBps: number
    bidSlope: number
    askSlope: number
    topBidSize: number
    topAskSize: number
    totalBidDepth: number
    totalAskDepth: number
    // derived features
    spreadVol: number
    imbalanceVol: number
    priceVol: number
    // temporal features
    imbalanceDelta: number
    spreadDelta: number
}

export interface PredictionSignal {
    timestamp: number
    direction: 'up' | 'down' | 'neutral'
    confidence: number
    features: MLFeatures
}

export class MLFeatureBuilder {
    private history: MLFeatures[] = []
    private maxHistory = 500
    private lastSnapshot: OrderBookSnapshot | null = null
    
    extractFeatures(snapshot: OrderBookSnapshot): MLFeatures | null {
        if (snapshot.bids.length < 10 || snapshot.asks.length < 10) return null
        
        const timestamp = snapshot.timestamp || Date.now()
        
        // basic imbalance
        const topBidSize = snapshot.bids[0].quantity
        const topAskSize = snapshot.asks[0].quantity
        const imbalance = (topBidSize - topAskSize) / (topBidSize + topAskSize)
        
        // depth imbalance at multiple levels
        const bidDepth5 = snapshot.bids.slice(0, 5).reduce((s, b) => s + b.quantity, 0)
        const askDepth5 = snapshot.asks.slice(0, 5).reduce((s, a) => s + a.quantity, 0)
        const depthImbalance5 = (bidDepth5 - askDepth5) / (bidDepth5 + askDepth5)
        
        const bidDepth10 = snapshot.bids.slice(0, 10).reduce((s, b) => s + b.quantity, 0)
        const askDepth10 = snapshot.asks.slice(0, 10).reduce((s, a) => s + a.quantity, 0)
        const depthImbalance10 = (bidDepth10 - askDepth10) / (bidDepth10 + askDepth10)
        
        // spread
        const spread = snapshot.asks[0].price - snapshot.bids[0].price
        const mid = (snapshot.bids[0].price + snapshot.asks[0].price) / 2
        const spreadBps = (spread / mid) * 10000
        
        // book slope
        const bidSlope = snapshot.bids.length >= 5 ? 
            (snapshot.bids[0].quantity - snapshot.bids[4].quantity) / 4 : 0
        const askSlope = snapshot.asks.length >= 5 ?
            (snapshot.asks[0].quantity - snapshot.asks[4].quantity) / 4 : 0
        
        // total depth
        const totalBidDepth = snapshot.bids.reduce((s, b) => s + b.quantity, 0)
        const totalAskDepth = snapshot.asks.reduce((s, a) => s + a.quantity, 0)
        
        // volatility features (rolling std over last 30 snapshots)
        const spreadVol = this.computeVolatility(this.history.map(h => h.spreadBps), 30)
        const imbalanceVol = this.computeVolatility(this.history.map(h => h.imbalance), 30)
        const priceVol = this.lastSnapshot ? 
            Math.abs(mid - (this.lastSnapshot.bids[0].price + this.lastSnapshot.asks[0].price) / 2) / mid * 10000 : 0
        
        // temporal deltas
        const lastFeatures = this.history[this.history.length - 1]
        const imbalanceDelta = lastFeatures ? imbalance - lastFeatures.imbalance : 0
        const spreadDelta = lastFeatures ? spreadBps - lastFeatures.spreadBps : 0
        
        this.lastSnapshot = snapshot
        
        return {
            timestamp,
            midPrice: mid,
            imbalance,
            depthImbalance5,
            depthImbalance10,
            spreadBps,
            bidSlope,
            askSlope,
            topBidSize,
            topAskSize,
            totalBidDepth,
            totalAskDepth,
            spreadVol,
            imbalanceVol,
            priceVol,
            imbalanceDelta,
            spreadDelta
        }
    }
    
    addFeatures(features: MLFeatures): void {
        this.history.push(features)
        if (this.history.length > this.maxHistory) {
            this.history.shift()
        }
    }
    
    computeVolatility(values: number[], window: number): number {
        if (values.length < 2) return 0
        const recent = values.slice(-window)
        const mean = recent.reduce((a, b) => a + b, 0) / recent.length
        const variance = recent.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / recent.length
        return Math.sqrt(variance)
    }
    
    predictDirection(features: MLFeatures, horizonSeconds = 5): PredictionSignal & { horizonSeconds: number; expectedReturnBps: number } {
        let score = 0

        // strong imbalance signals direction
        if (features.depthImbalance5 > 0.3) score += 2
        if (features.depthImbalance5 < -0.3) score -= 2

        // imbalance increasing suggests continuation
        if (features.imbalanceDelta > 0.1) score += 1
        if (features.imbalanceDelta < -0.1) score -= 1

        // widening spread suggests uncertainty/reversal
        if (features.spreadDelta > 1) score -= 0.5

        // bid/ask slope
        if (features.bidSlope > 0) score += 0.5
        if (features.askSlope > 0) score -= 0.5

        // volatility dampens prospective movement (higher vol -> lower confident magnitude)
        const volFactor = Math.max(0.1, 1 - features.imbalanceVol / 2)
        score *= volFactor

        // map score to direction
        const direction: 'up' | 'down' | 'neutral' = score > 0.5 ? 'up' : score < -0.5 ? 'down' : 'neutral'

        // confidence maps score magnitude through a smooth sigmoid-like mapping to [0,1]
        const raw = Math.abs(score)
        const confidence = Math.tanh(raw / 2) // gentle mapping, saturates at 1

        // conservative estimate 
        const baseFactor = 6 // scaling constant to convert score->bps (tunable)
        const horizonFactor = Math.log1p(Math.max(1, horizonSeconds))
        const volAdjust = Math.max(0.1, 1 - features.imbalanceVol / 3)
        const expectedReturnBps = score * baseFactor * horizonFactor * volAdjust

        return {
            timestamp: features.timestamp,
            direction,
            confidence: Math.max(0, Math.min(1, confidence)),
            features,
            horizonSeconds,
            expectedReturnBps
        }
    }

    // convenience: predict multiple horizons at once (useful for UI summaries)
    predictMultipleHorizons(features: MLFeatures, horizons: number[] = [1, 5, 30]) {
        return horizons.map(h => this.predictDirection(features, h))
    }
    
    getHistory(): MLFeatures[] {
        return this.history
    }
    
    exportCSV(): string {
        const headers = [
            'timestamp', 'midPrice', 'imbalance', 'depthImbalance5', 'depthImbalance10',
            'spreadBps', 'bidSlope', 'askSlope', 'topBidSize', 'topAskSize',
            'totalBidDepth', 'totalAskDepth', 'spreadVol', 'imbalanceVol',
            'priceVol', 'imbalanceDelta', 'spreadDelta'
        ]
        
        const rows = this.history.map(f => [
            f.timestamp,
            f.midPrice.toFixed(6),
            f.imbalance.toFixed(4),
            f.depthImbalance5.toFixed(4),
            f.depthImbalance10.toFixed(4),
            f.spreadBps.toFixed(2),
            f.bidSlope.toFixed(4),
            f.askSlope.toFixed(4),
            f.topBidSize.toFixed(4),
            f.topAskSize.toFixed(4),
            f.totalBidDepth.toFixed(2),
            f.totalAskDepth.toFixed(2),
            f.spreadVol.toFixed(4),
            f.imbalanceVol.toFixed(4),
            f.priceVol.toFixed(4),
            f.imbalanceDelta.toFixed(4),
            f.spreadDelta.toFixed(4)
        ].join(','))
        
        return [headers.join(','), ...rows].join('\n')
    }
}
