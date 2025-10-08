import type { OrderBookSnapshot, HistoricalEvent } from './types'

export class ReplaySystem {
    events: HistoricalEvent[]
    currentEvent: HistoricalEvent | null
    currentIndex: number
    isPlaying: boolean
    playbackSpeed: number
    listeners: Record<string, ((data: any) => void)[]>
    playbackInterval: NodeJS.Timeout | null
    
    constructor() {
        this.events = this.loadHistoricalEvents()
        this.currentEvent = null
        this.currentIndex = 0
        this.isPlaying = false
        this.playbackSpeed = 1
        this.listeners = {}
        this.playbackInterval = null
    }
    
    loadHistoricalEvents(): HistoricalEvent[] {
        return [
            {
                name: 'flash crash',
                symbol: 'BTC-USD',
                date: '2021-05-19',
                description: 'bitcoin flash crash - dropped from 43k to 30k in hours',
                data: this.generateFlashCrashData()
            },
            {
                name: 'liquidity squeeze',
                symbol: 'ETH-USD',
                date: '2022-11-09',
                description: 'ftx collapse causing massive liquidity drain',
                data: this.generateLiquiditySqueezeData()
            },
            {
                name: 'pump and dump',
                symbol: 'SOL-USD',
                date: '2023-12-15',
                description: 'coordinated pump followed by rapid dump',
                data: this.generatePumpDumpData()
            },
            {
                name: 'whale accumulation',
                symbol: 'BTC-USD',
                date: '2024-01-10',
                description: 'large whale slowly accumulating position',
                data: this.generateWhaleAccumulationData()
            }
        ]
    }
    
    generateFlashCrashData(): OrderBookSnapshot[] {
        const snapshots: OrderBookSnapshot[] = []
        const basePrice = 43000
        
        for (let i = 0; i < 100; i++) {
            const priceDecline = i < 50 ? i * 260 : 13000
            const midPrice = basePrice - priceDecline
            
            const volatility = i < 50 ? i / 10 : 5
            
            const bids: { price: number; quantity: number }[] = []
            const asks: { price: number; quantity: number }[] = []
            
            for (let j = 0; j < 20; j++) {
                const bidPrice = midPrice - (j * 10) - volatility
                const askPrice = midPrice + (j * 10) + volatility
                
                const liquidityFactor = i < 50 ? (50 - i) / 50 : 0.2
                
                bids.push({
                    price: bidPrice,
                    quantity: (Math.random() * 5 + 1) * liquidityFactor
                })
                
                asks.push({
                    price: askPrice,
                    quantity: (Math.random() * 5 + 1) * liquidityFactor
                })
            }
            
            snapshots.push({
                bids,
                asks,
                timestamp: Date.now() + i * 1000
            })
        }
        
        return snapshots
    }
    
    generateLiquiditySqueezeData(): OrderBookSnapshot[] {
        const snapshots: OrderBookSnapshot[] = []
        const basePrice = 1200
        
        for (let i = 0; i < 100; i++) {
            const spreadWidening = i < 60 ? i * 0.5 : 30
            
            const bids: { price: number; quantity: number }[] = []
            const asks: { price: number; quantity: number }[] = []
            
            const liquidityDrain = i < 60 ? (60 - i) / 60 : 0.1
            
            for (let j = 0; j < 20; j++) {
                bids.push({
                    price: basePrice - spreadWidening - (j * 2),
                    quantity: (Math.random() * 3 + 0.5) * liquidityDrain
                })
                
                asks.push({
                    price: basePrice + spreadWidening + (j * 2),
                    quantity: (Math.random() * 3 + 0.5) * liquidityDrain
                })
            }
            
            snapshots.push({
                bids,
                asks,
                timestamp: Date.now() + i * 1000
            })
        }
        
        return snapshots
    }
    
    generatePumpDumpData(): OrderBookSnapshot[] {
        const snapshots: OrderBookSnapshot[] = []
        const basePrice = 100
        
        for (let i = 0; i < 120; i++) {
            let priceChange = 0
            
            if (i < 40) {
                priceChange = i * 2
            } else if (i < 80) {
                priceChange = 80 + (i - 40) * 1.5
            } else {
                priceChange = 140 - (i - 80) * 3
            }
            
            const midPrice = basePrice + priceChange
            
            const bids: { price: number; quantity: number }[] = []
            const asks: { price: number; quantity: number }[] = []
            
            const buyPressure = i < 40 ? 3 : i < 80 ? 5 : 1
            const sellPressure = i < 40 ? 1 : i < 80 ? 1.5 : 5
            
            for (let j = 0; j < 20; j++) {
                bids.push({
                    price: midPrice - (j * 0.5),
                    quantity: (Math.random() * 2 + 1) * buyPressure
                })
                
                asks.push({
                    price: midPrice + (j * 0.5),
                    quantity: (Math.random() * 2 + 1) * sellPressure
                })
            }
            
            snapshots.push({
                bids,
                asks,
                timestamp: Date.now() + i * 1000
            })
        }
        
        return snapshots
    }
    
    generateWhaleAccumulationData(): OrderBookSnapshot[] {
        const snapshots: OrderBookSnapshot[] = []
        const basePrice = 45000
        
        for (let i = 0; i < 100; i++) {
            const bids: { price: number; quantity: number }[] = []
            const asks: { price: number; quantity: number }[] = []
            
            for (let j = 0; j < 20; j++) {
                const bidQty = j < 5 && i > 20 && i % 10 < 5
                    ? Math.random() * 10 + 15
                    : Math.random() * 3 + 1
                
                bids.push({
                    price: basePrice - (j * 10),
                    quantity: bidQty
                })
                
                asks.push({
                    price: basePrice + (j * 10),
                    quantity: Math.random() * 3 + 1
                })
            }
            
            snapshots.push({
                bids,
                asks,
                timestamp: Date.now() + i * 1000
            })
        }
        
        return snapshots
    }
    
    loadEvent(eventName: string): void {
        const event = this.events.find(e => e.name === eventName)
        if (event) {
            this.currentEvent = event
            this.currentIndex = 0
            this.emit('eventLoaded', event)
        }
    }
    
    play(): void {
        if (!this.currentEvent || this.isPlaying) return
        
        this.isPlaying = true
        this.playbackInterval = setInterval(() => {
            this.step()
        }, 1000 / this.playbackSpeed)
    }
    
    pause(): void {
        this.isPlaying = false
        if (this.playbackInterval) {
            clearInterval(this.playbackInterval)
            this.playbackInterval = null
        }
    }
    
    step(): void {
        if (!this.currentEvent) return
        
        if (this.currentIndex >= this.currentEvent.data.length) {
            this.pause()
            this.emit('playbackComplete')
            return
        }
        
        const snapshot = this.currentEvent.data[this.currentIndex]
        this.emit('update', snapshot)
        this.currentIndex++
        
        const progress = (this.currentIndex / this.currentEvent.data.length) * 100
        this.emit('progress', progress)
    }
    
    setSpeed(speed: number): void {
        this.playbackSpeed = speed
        if (this.isPlaying) {
            this.pause()
            this.play()
        }
    }
    
    seek(percentage: number): void {
        if (!this.currentEvent) return
        
        this.currentIndex = Math.floor((percentage / 100) * this.currentEvent.data.length)
        this.step()
    }
    
    reset(): void {
        this.pause()
        this.currentIndex = 0
    }
    
    on(event: string, callback: (data: any) => void): void {
        if (!this.listeners[event]) {
            this.listeners[event] = []
        }
        this.listeners[event].push(callback)
    }
    
    emit(event: string, data?: any): void {
        if (this.listeners[event]) {
            this.listeners[event].forEach(callback => callback(data))
        }
    }
    
    getAvailableEvents(): HistoricalEvent[] {
        return this.events
    }
    
    addCustomEvent(event: HistoricalEvent): void {
        this.events.push(event)
        this.emit('customEventAdded', event)
    }
}
