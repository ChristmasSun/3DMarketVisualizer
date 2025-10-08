export interface OrderBookLevel {
    price: number
    quantity: number
}

export interface OrderBookSnapshot {
    bids: OrderBookLevel[]
    asks: OrderBookLevel[]
    timestamp?: number
}

export interface OrderBookUpdate {
    bids: OrderBookLevel[]
    asks: OrderBookLevel[]
}

export interface SpreadMetric {
    absolute: number
    bps: number
    percentage: number
}

export interface DepthMetric {
    bid: number
    ask: number
    total: number
}

export interface MetricValue {
    time: number
    value: any
}

export interface SpoofingEvent {
    side: 'bid' | 'ask'
    level: number
    severity: number
    timestamp: number
}

export interface AnalyticsSummary {
    avgSpread: string
    avgImbalance: string
    avgDepth: string
    volatility: string
    liquidityScore: string
}

export interface Trade {
    id: string
    side: 'buy' | 'sell'
    price: number
    size: number
    time: string
}

export interface HistoricalEvent {
    name: string
    symbol: string
    date: string
    description: string
    data: OrderBookSnapshot[]
}

export interface CameraView {
    pos: [number, number, number]
    target: [number, number, number]
}
