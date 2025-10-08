import type { OrderBookSnapshot } from './types'

export interface CorrelationResult {
    feature: string
    correlation: number
    pValue: number
    lag: number
}

export interface FeatureTimeSeries {
    timestamps: number[]
    values: number[]
}

export class CorrelationAnalyzer {
    private snapshots: OrderBookSnapshot[] = []
    private maxHistory = 1000
    
    addSnapshot(snapshot: OrderBookSnapshot): void {
        this.snapshots.push(snapshot)
        if (this.snapshots.length > this.maxHistory) {
            this.snapshots.shift()
        }
    }
    
    clear(): void {
        this.snapshots = []
    }
    
    // extract price return series (percentage change) (maybe change this? idk)
    extractPriceReturns(horizon: number = 5): FeatureTimeSeries {
        const timestamps: number[] = []
        const values: number[] = []
        
        for (let i = 0; i < this.snapshots.length - horizon; i++) {
            const current = this.snapshots[i]
            const future = this.snapshots[i + horizon]
            
            if (current.bids.length > 0 && current.asks.length > 0 &&
                future.bids.length > 0 && future.asks.length > 0) {
                const currentMid = (current.bids[0].price + current.asks[0].price) / 2
                const futureMid = (future.bids[0].price + future.asks[0].price) / 2
                const ret = ((futureMid - currentMid) / currentMid) * 10000 // bps
                
                timestamps.push(current.timestamp || Date.now())
                values.push(ret)
            }
        }
        
        return { timestamps, values }
    }
    
    // order book imbalance at top of book
    extractImbalance(): FeatureTimeSeries {
        const timestamps: number[] = []
        const values: number[] = []
        
        this.snapshots.forEach(snap => {
            if (snap.bids.length > 0 && snap.asks.length > 0) {
                const bidSize = snap.bids[0].quantity
                const askSize = snap.asks[0].quantity
                const imbalance = (bidSize - askSize) / (bidSize + askSize)
                
                timestamps.push(snap.timestamp || Date.now())
                values.push(imbalance)
            }
        })
        
        return { timestamps, values }
    }
    
    // depth-weighted imbalance (top 5 levels)
    extractDepthImbalance(levels: number = 5): FeatureTimeSeries {
        const timestamps: number[] = []
        const values: number[] = []
        
        this.snapshots.forEach(snap => {
            const bidDepth = snap.bids.slice(0, levels).reduce((sum, b) => sum + b.quantity, 0)
            const askDepth = snap.asks.slice(0, levels).reduce((sum, a) => sum + a.quantity, 0)
            
            if (bidDepth + askDepth > 0) {
                const imbalance = (bidDepth - askDepth) / (bidDepth + askDepth)
                timestamps.push(snap.timestamp || Date.now())
                values.push(imbalance)
            }
        })
        
        return { timestamps, values }
    }
    
    // spread in bps
    extractSpread(): FeatureTimeSeries {
        const timestamps: number[] = []
        const values: number[] = []
        
        this.snapshots.forEach(snap => {
            if (snap.bids.length > 0 && snap.asks.length > 0) {
                const spread = snap.asks[0].price - snap.bids[0].price
                const mid = (snap.bids[0].price + snap.asks[0].price) / 2
                const spreadBps = (spread / mid) * 10000
                
                timestamps.push(snap.timestamp || Date.now())
                values.push(spreadBps)
            }
        })
        
        return { timestamps, values }
    }
    
    // book slope (rate of depth decay)
    extractBookSlope(side: 'bid' | 'ask'): FeatureTimeSeries {
        const timestamps: number[] = []
        const values: number[] = []
        
        this.snapshots.forEach(snap => {
            const levels = side === 'bid' ? snap.bids : snap.asks
            if (levels.length >= 5) {
                // simple slope: (qty[0] - qty[4]) / 4
                const slope = (levels[0].quantity - levels[4].quantity) / 4
                timestamps.push(snap.timestamp || Date.now())
                values.push(slope)
            }
        })
        
        return { timestamps, values }
    }
    
    // pearson correlation between two time series
    pearsonCorrelation(x: number[], y: number[]): number {
        const n = Math.min(x.length, y.length)
        if (n < 2) return 0
        
        const xSlice = x.slice(0, n)
        const ySlice = y.slice(0, n)
        
        const meanX = xSlice.reduce((a, b) => a + b, 0) / n
        const meanY = ySlice.reduce((a, b) => a + b, 0) / n
        
        let num = 0
        let denX = 0
        let denY = 0
        
        for (let i = 0; i < n; i++) {
            const dx = xSlice[i] - meanX
            const dy = ySlice[i] - meanY
            num += dx * dy
            denX += dx * dx
            denY += dy * dy
        }
        
        if (denX === 0 || denY === 0) return 0
        return num / Math.sqrt(denX * denY)
    }
    
    // lagged correlation: how feature at time t correlates with price return at t+lag
    laggedCorrelation(feature: number[], returns: number[], lag: number): number {
        if (lag >= feature.length || lag >= returns.length) return 0
        
        const featureLagged = feature.slice(0, feature.length - lag)
        const returnsFuture = returns.slice(lag)
        
        return this.pearsonCorrelation(featureLagged, returnsFuture)
    }
    
    // compute correlations for all features at different lags
    computeCorrelations(horizon: number = 5, maxLag: number = 10): CorrelationResult[] {
        const results: CorrelationResult[] = []
        
        const returns = this.extractPriceReturns(horizon)
        const imbalance = this.extractImbalance()
        const depthImbalance = this.extractDepthImbalance(5)
        const spread = this.extractSpread()
        const bidSlope = this.extractBookSlope('bid')
        const askSlope = this.extractBookSlope('ask')
        
        const features = [
            { name: 'imbalance', data: imbalance.values },
            { name: 'depth_imbalance', data: depthImbalance.values },
            { name: 'spread_bps', data: spread.values },
            { name: 'bid_slope', data: bidSlope.values },
            { name: 'ask_slope', data: askSlope.values }
        ]
        
        for (const feat of features) {
            for (let lag = 0; lag <= maxLag; lag++) {
                const corr = this.laggedCorrelation(feat.data, returns.values, lag)
                results.push({
                    feature: feat.name,
                    correlation: corr,
                    pValue: this.approximatePValue(corr, Math.min(feat.data.length, returns.values.length)),
                    lag
                })
            }
        }
        
        return results.sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation))
    }
    
    // rough p-value approximation using t-distribution
    approximatePValue(r: number, n: number): number {
        if (n < 3) return 1
        const t = r * Math.sqrt((n - 2) / (1 - r * r))
        // simplified: |t| > 2 roughly p < 0.05 for large n
        return Math.abs(t) > 2 ? 0.01 : 0.5
    }
    
    // summary stats
    getSummary(horizon: number = 5): any {
        const correlations = this.computeCorrelations(horizon, 10)
        const topCorr = correlations.slice(0, 5)
        
        return {
            totalSnapshots: this.snapshots.length,
            horizon,
            topCorrelations: topCorr,
            avgAbsCorrelation: correlations.reduce((sum, c) => sum + Math.abs(c.correlation), 0) / correlations.length
        }
    }
}
