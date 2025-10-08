import { OrderBookAnalytics } from './analytics'
import type { OrderBookLevel } from './types'

// simple test runner
function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error(`assertion failed: ${message}`)
    }
}

function runTests(): void {
    console.log('running analytics tests...')
    
    testSpreadCalculation()
    testImbalanceCalculation()
    testDepthCalculation()
    testVolatilityCalculation()
    testLiquidityScore()
    
    console.log('all tests passed ✅')
}

function testSpreadCalculation(): void {
    const analytics = new OrderBookAnalytics()
    
    const bids: OrderBookLevel[] = [
        { price: 100, quantity: 10 },
        { price: 99, quantity: 5 }
    ]
    
    const asks: OrderBookLevel[] = [
        { price: 101, quantity: 10 },
        { price: 102, quantity: 5 }
    ]
    
    analytics.update(bids, asks)
    
    const snapshot = analytics['history'][0]
    const spread = analytics['calculateSpread'](snapshot)
    
    assert(spread.absolute === 1, 'spread absolute should be 1')
    assert(spread.bps > 0, 'spread bps should be positive')
    
    console.log('✓ spread calculation')
}

function testImbalanceCalculation(): void {
    const analytics = new OrderBookAnalytics()
    
    const bids: OrderBookLevel[] = [
        { price: 100, quantity: 20 },
        { price: 99, quantity: 10 }
    ]
    
    const asks: OrderBookLevel[] = [
        { price: 101, quantity: 5 },
        { price: 102, quantity: 5 }
    ]
    
    analytics.update(bids, asks)
    
    const snapshot = analytics['history'][0]
    const imbalance = analytics['calculateImbalance'](snapshot)
    
    // bid volume (30) > ask volume (10), so imbalance should be positive
    assert(imbalance > 0, 'imbalance should be positive when more bid volume')
    assert(imbalance <= 1, 'imbalance should be <= 1')
    
    console.log('✓ imbalance calculation')
}

function testDepthCalculation(): void {
    const analytics = new OrderBookAnalytics()
    
    const bids: OrderBookLevel[] = [
        { price: 100, quantity: 10 },
        { price: 99, quantity: 5 }
    ]
    
    const asks: OrderBookLevel[] = [
        { price: 101, quantity: 8 },
        { price: 102, quantity: 4 }
    ]
    
    analytics.update(bids, asks)
    
    const snapshot = analytics['history'][0]
    const depth = analytics['calculateDepth'](snapshot, 0.1)
    
    assert(depth.bid > 0, 'bid depth should be positive')
    assert(depth.ask > 0, 'ask depth should be positive')
    assert(depth.total === depth.bid + depth.ask, 'total depth should equal bid + ask')
    
    console.log('✓ depth calculation')
}

function testVolatilityCalculation(): void {
    const analytics = new OrderBookAnalytics()
    
    // add multiple snapshots with changing prices
    for (let i = 0; i < 20; i++) {
        const price = 100 + Math.sin(i * 0.5) * 5
        const bids: OrderBookLevel[] = [{ price: price - 0.5, quantity: 10 }]
        const asks: OrderBookLevel[] = [{ price: price + 0.5, quantity: 10 }]
        analytics.update(bids, asks)
    }
    
    const volatility = analytics['calculateVolatility']()
    
    assert(volatility >= 0, 'volatility should be non-negative')
    
    console.log('✓ volatility calculation')
}

function testLiquidityScore(): void {
    const analytics = new OrderBookAnalytics()
    
    const bids: OrderBookLevel[] = [
        { price: 100, quantity: 100 }
    ]
    
    const asks: OrderBookLevel[] = [
        { price: 100.1, quantity: 100 }
    ]
    
    analytics.update(bids, asks)
    
    const score = analytics.getLiquidityScore()
    
    assert(score >= 0, 'liquidity score should be non-negative')
    assert(score <= 100, 'liquidity score should be <= 100')
    
    console.log('✓ liquidity score')
}

// run tests if in node environment
if (typeof process !== 'undefined' && process.versions?.node) {
    runTests()
}

export { runTests }
