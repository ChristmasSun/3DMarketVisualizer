import { OrderBookVisualizer } from './visualizer.js'
import { createExchange, type ExchangeAdapter, type Exchange } from './exchanges.js'
import { OrderBookAnalytics } from './analytics.js'
import { ReplaySystem } from './replay.js'
import { HistoricalDataService } from './historical.js'
import { CorrelationAnalyzer } from './correlation.js'
import { MLFeatureBuilder } from './mlfeatures.js'
import { logger } from './logger.js'
import { perfMonitor } from './performance.js'
import type { OrderBookSnapshot, Trade } from './types'

let visualizer: any
let orderBook: ExchangeAdapter | null
let analytics: OrderBookAnalytics
let replaySystem: ReplaySystem
let historicalService: HistoricalDataService
let correlationAnalyzer: CorrelationAnalyzer
let mlFeatureBuilder: MLFeatureBuilder
let updateCount = 0
let isConnected = false
let autoRotate = false
let isReplayMode = false
let currentExchange: Exchange = 'coinbase'
let historicalBuffer: OrderBookSnapshot[] = []
const maxBufferSize = 600
let updatesThisSecond = 0
let lastUpdatesTick = Date.now()
const updatesPerSecEl = () => document.getElementById('updates-per-sec')
const exchangeBadgeEl = () => document.getElementById('exchange-badge')
const ML_SERVER_URL = import.meta.env.VITE_ML_SERVER_URL || ''
let useMLServer = !!ML_SERVER_URL

function canonicalizeSnapshot(raw: any) {
    // ensure bids/asks arrays, numeric prices/quantities, sorted and truncated to visualizer max
    const bids = (raw.bids || raw.snapshot?.bids || []).map((b: any) => ({ price: Number(b.price ?? b[0]), quantity: Number(b.quantity ?? b[1]) }))
        .sort((a: any, b: any) => b.price - a.price)
    const asks = (raw.asks || raw.snapshot?.asks || []).map((a: any) => ({ price: Number(a.price ?? a[0]), quantity: Number(a.quantity ?? a[1]) }))
        .sort((a: any, b: any) => a.price - b.price)

    // pad/truncate to visualizer maxLevels (safe default 20)
    const maxLevels = 20
    const pad = (arr: any[]) => {
        const out = arr.slice(0, maxLevels)
        while (out.length < maxLevels) out.push({ price: out.length ? out[out.length - 1].price : 0, quantity: 0 })
        return out
    }

    return { bids: pad(bids), asks: pad(asks) }
}

function init(): void {
    const container = document.getElementById('canvas-container')
    if (!container) {
        throw new Error('canvas-container element not found')
    }
    
    // setup logger
    const logContent = document.getElementById('log-content')
    if (logContent) {
        logger.setContainer(logContent)
    }
    // show only info and trade entries in the visible event log
    logger.setVisibleLevels(['info', 'trade'])
    logger.info('initializing market visualization')
    
    visualizer = new OrderBookVisualizer(container)
    analytics = new OrderBookAnalytics()
    replaySystem = new ReplaySystem()
    historicalService = new HistoricalDataService()
    correlationAnalyzer = new CorrelationAnalyzer()
    mlFeatureBuilder = new MLFeatureBuilder()
    
    const symbolSelectEl = document.getElementById('symbol-select') as HTMLSelectElement
    const symbol = symbolSelectEl ? symbolSelectEl.value : 'BTC-USD'
    const exchangeSelect = document.getElementById('exchange-select') as HTMLSelectElement
    // default to coinbase on initial load. user can still change the dropdown after load
    if (exchangeSelect) {
        exchangeSelect.value = 'coinbase'
        currentExchange = 'coinbase'
    } else {
        currentExchange = 'coinbase'
    }

    // normalize symbol for exchanges that don't use hyphens (e.g., binance.us expects BTCUSD)
    const normalizedSymbol = (exchangeSelect && exchangeSelect.value === 'binance_us') ? symbol.replace('-', '').toUpperCase() : symbol

    orderBook = createExchange(currentExchange, normalizedSymbol)
    
    logger.info(`connecting to ${currentExchange} ${symbol}`)
    
    orderBook.on('update', (data: OrderBookSnapshot | any) => {
        updateCount++
        // canonicalize snapshot: ensure sorted numeric arrays and pad/truncate to maxLevels
        const canonical = canonicalizeSnapshot(data)
        analytics.update(canonical.bids, canonical.asks)
        updateUI({ ...canonical })
        updateAnalytics()
        visualizer.updateOrderBook(canonical.bids, canonical.asks)
        
        // ml and correlation analysis
        correlationAnalyzer.addSnapshot(canonical)
        const features = mlFeatureBuilder.extractFeatures(canonical)
        if (features) {
            mlFeatureBuilder.addFeatures(features)
            
            if (useMLServer) {
                fetchMLPrediction(features).then(serverPrediction => {
                    if (serverPrediction) {
                        updateMLPrediction([serverPrediction])
                    } else {
                        const multi = mlFeatureBuilder.predictMultipleHorizons(features, [1, 5, 30])
                        updateMLPrediction(multi)
                    }
                }).catch(() => {
                    const multi = mlFeatureBuilder.predictMultipleHorizons(features, [1, 5, 30])
                    updateMLPrediction(multi)
                })
            } else {
                const multi = mlFeatureBuilder.predictMultipleHorizons(features, [1, 5, 30])
                updateMLPrediction(multi)
            }
        }
        
        // store in historical buffer for custom replay
        historicalBuffer.push({ ...canonical, timestamp: Date.now() })
        if (historicalBuffer.length > maxBufferSize) {
            historicalBuffer.shift()
        }
        
        // log interesting events (keep these as info/trade only)
        if (updateCount % 10 === 0) {
            const spread = data.asks[0]?.price - data.bids[0]?.price
            if (spread > 100) {
                logger.info(`wide spread: ${spread.toFixed(2)}`)
            }
        }

        // updates per second counter
        updatesThisSecond++
        const now = Date.now()
        if (now - lastUpdatesTick >= 1000) {
            const el = updatesPerSecEl()
            if (el) el.textContent = `${updatesThisSecond} /s`
            updatesThisSecond = 0
            lastUpdatesTick = now
        }

        // update exchange badge
        const badge = exchangeBadgeEl()
        if (badge) badge.textContent = `${currentExchange}`
    })
    
    orderBook.on('trades', (trades: Trade[]) => {
        trades.forEach(trade => {
            logger.trade(trade.side, trade.price, trade.size)
            visualizer.spawnTradeParticle(trade.side)
        })
    })
    
    // auto-connect to live feed on load
    orderBook.connect()
    isConnected = true
    const toggleBtn = document.getElementById('toggle-connection')
    if (toggleBtn) toggleBtn.textContent = 'DISCONNECT'
    logger.event('connected to live feed')
    // set badge
    if (exchangeBadgeEl()) exchangeBadgeEl()!.textContent = `${currentExchange}`
    
    replaySystem.on('update', (data: OrderBookSnapshot) => {
        updateCount++
        analytics.update(data.bids, data.asks)
        updateUI(data)
        updateAnalytics()
        visualizer.updateOrderBook(data.bids, data.asks)
    })
    
    replaySystem.on('progress', (percentage: number) => {
        const slider = document.getElementById('replay-slider') as HTMLInputElement
        slider.value = percentage.toString()
        document.getElementById('replay-progress')!.textContent = `${Math.floor(percentage)}%`
    })
    
    replaySystem.on('playbackComplete', () => {
        document.getElementById('replay-play')!.textContent = 'replay'
    })
    
    setupControls()
    setupReplayControls()
    animate()
}

function setupReplayControls(): void {
    const modeToggle = document.getElementById('mode-toggle') as HTMLButtonElement
    const eventSelect = document.getElementById('event-select') as HTMLSelectElement
    const playBtn = document.getElementById('replay-play') as HTMLButtonElement
    const speedSelect = document.getElementById('replay-speed') as HTMLSelectElement
    const slider = document.getElementById('replay-slider') as HTMLInputElement
    
    const events = replaySystem.getAvailableEvents()
    events.forEach(event => {
        const option = document.createElement('option')
        option.value = event.name
        option.textContent = `${event.name} (${event.date})`
        eventSelect.appendChild(option)
    })
    
    modeToggle.addEventListener('click', () => {
        isReplayMode = !isReplayMode
        
        if (isReplayMode) {
            if (isConnected && orderBook) {
                orderBook.disconnect()
                isConnected = false
            }
            document.getElementById('live-controls')!.style.display = 'none'
            document.getElementById('replay-controls')!.style.display = 'block'
            modeToggle.textContent = 'SWITCH TO LIVE'
            document.getElementById('mode-indicator')!.textContent = 'REPLAY'
            
            const firstEvent = events[0].name
            replaySystem.loadEvent(firstEvent)
        } else {
            replaySystem.pause()
            replaySystem.reset()
            document.getElementById('live-controls')!.style.display = 'block'
            document.getElementById('replay-controls')!.style.display = 'none'
            modeToggle.textContent = 'SWITCH TO REPLAY'
            document.getElementById('mode-indicator')!.textContent = 'LIVE'
            
            // reconnect to live feed if orderbook exists
            if (orderBook && !isConnected) {
                orderBook.connect()
                isConnected = true
                const toggleBtn = document.getElementById('toggle-connection')
                if (toggleBtn) toggleBtn.textContent = 'DISCONNECT'
            }
        }
    })
    
    eventSelect.addEventListener('change', (e) => {
        const target = e.target as HTMLSelectElement
        replaySystem.pause()
        replaySystem.loadEvent(target.value)
        playBtn.textContent = 'PLAY'
    })
    
    playBtn.addEventListener('click', () => {
        if (replaySystem.isPlaying) {
            replaySystem.pause()
            playBtn.textContent = 'PLAY'
        } else {
            replaySystem.play()
            playBtn.textContent = 'PAUSE'
        }
    })
    
    speedSelect.addEventListener('change', (e) => {
        const target = e.target as HTMLSelectElement
        replaySystem.setSpeed(parseFloat(target.value))
    })
    
    slider.addEventListener('input', (e) => {
        const target = e.target as HTMLInputElement
        replaySystem.seek(parseFloat(target.value))
    })
    
    document.getElementById('replay-reset')!.addEventListener('click', () => {
        replaySystem.reset()
        playBtn.textContent = 'PLAY'
    })
    
    // historical data controls
    const historicalRangeSelect = document.getElementById('historical-range') as HTMLSelectElement
    const customDateInputs = document.getElementById('custom-date-inputs')
    const loadHistoricalBtn = document.getElementById('load-historical') as HTMLButtonElement
    const startDateInput = document.getElementById('start-date') as HTMLInputElement
    const endDateInput = document.getElementById('end-date') as HTMLInputElement
    
    if (historicalRangeSelect) {
        historicalRangeSelect.addEventListener('change', () => {
            if (customDateInputs) {
                customDateInputs.style.display = 
                    historicalRangeSelect.value === 'custom' ? 'block' : 'none'
            }
        })
    }
    
    if (loadHistoricalBtn) {
        loadHistoricalBtn.addEventListener('click', async () => {
            const range = historicalRangeSelect.value as 'hour' | 'day' | 'week' | 'custom'
            const symbolSelect = document.getElementById('symbol-select') as HTMLSelectElement
            const symbol = symbolSelect?.value || 'BTC-USD'
            
            logger.info(`loading historical data: ${range}`)
            loadHistoricalBtn.textContent = 'LOADING...'
            loadHistoricalBtn.disabled = true
            
            let snapshots: OrderBookSnapshot[] = []
            
            if (range === 'custom' && startDateInput && endDateInput) {
                const start = new Date(startDateInput.value)
                const end = new Date(endDateInput.value)
                snapshots = await historicalService.fetchHistoricalRange(
                    currentExchange,
                    symbol,
                    'custom',
                    start,
                    end
                )
            } else {
                snapshots = await historicalService.fetchHistoricalRange(
                    currentExchange,
                    symbol,
                    range
                )
            }
            
            if (snapshots.length > 0) {
                const eventName = `historical_${range}_${Date.now()}`
                replaySystem.addCustomEvent({
                    name: eventName,
                    symbol: symbol,
                    date: new Date().toISOString().split('T')[0],
                    description: `historical ${range} data (${snapshots.length} snapshots)`,
                    data: snapshots
                })
                
                // update event dropdown
                const option = document.createElement('option')
                option.value = eventName
                option.textContent = `HISTORICAL: ${range.toUpperCase()} (${snapshots.length})`
                eventSelect.appendChild(option)
                eventSelect.value = eventName
                
                replaySystem.loadEvent(eventName)
                logger.info(`loaded ${snapshots.length} historical snapshots`)
            } else {
                logger.warn('no historical data available')
            }
            
            loadHistoricalBtn.textContent = 'LOAD HISTORICAL'
            loadHistoricalBtn.disabled = false
        })
    }
}

function updateUI(data: OrderBookSnapshot): void {
    const symbolEl = document.getElementById('symbol')
    if (orderBook && symbolEl) {
        symbolEl.textContent = orderBook.symbol.toUpperCase()
    }
    const updatesEl = document.getElementById('updates')
    if (updatesEl) updatesEl.textContent = updateCount.toString()

    if (data.bids.length > 0 && data.asks.length > 0) {
        const bestBid = data.bids[0].price
        const bestAsk = data.asks[0].price
        const spread = bestAsk - bestBid
        const spreadBps = (spread / bestBid) * 10000

        const priceEl = document.getElementById('price')
        if (priceEl) priceEl.textContent = ((bestBid + bestAsk) / 2).toFixed(2)
        const spreadEl = document.getElementById('spread')
        if (spreadEl) spreadEl.textContent = `${spread.toFixed(2)} (${spreadBps.toFixed(1)} bps)`
        const bestBidEl = document.getElementById('best-bid')
        if (bestBidEl) bestBidEl.textContent = bestBid.toFixed(2)
        const bestAskEl = document.getElementById('best-ask')
        if (bestAskEl) bestAskEl.textContent = bestAsk.toFixed(2)

        const bidVol = data.bids.reduce((sum, b) => sum + b.quantity, 0)
        const askVol = data.asks.reduce((sum, a) => sum + a.quantity, 0)

        const bidVolEl = document.getElementById('bid-vol')
        if (bidVolEl) bidVolEl.textContent = bidVol.toFixed(2)
        const askVolEl = document.getElementById('ask-vol')
        if (askVolEl) askVolEl.textContent = askVol.toFixed(2)
    }
    
    // update fps display
    const metrics = perfMonitor.getMetrics()
    const fpsEl = document.getElementById('fps')
    if (fpsEl) {
        fpsEl.textContent = String(metrics.fps)
        if (metrics.fps < 30) {
            fpsEl.style.color = '#ff4444'
        } else if (metrics.fps < 50) {
            fpsEl.style.color = '#ff0'
        } else {
            fpsEl.style.color = '#0f0'
        }
    }
}

function updateAnalytics(): void {
    const summary = analytics.getMetricsSummary()
    
    const spreadEl = document.getElementById('avg-spread')
    if (spreadEl) spreadEl.textContent = `${summary.avgSpread} bps`
    const imbalanceEl = document.getElementById('imbalance')
    if (imbalanceEl) imbalanceEl.textContent = `${summary.avgImbalance}%`
    const liquidityEl = document.getElementById('liquidity-score')
    if (liquidityEl) liquidityEl.textContent = String(summary.liquidityScore)
    const volEl = document.getElementById('volatility')
    if (volEl) volEl.textContent = `${summary.volatility}%`

    const spoofing = analytics.detectSpoofing()
    const spoofingEl = document.getElementById('spoofing-alerts')
    if (spoofingEl) {
        if (spoofing.length > 0) {
            spoofingEl.textContent = `${spoofing.length} events`
            spoofingEl.style.color = '#ff4444'
            logger.warn(`spoofing detected: ${spoofing.length} events`)
        } else {
            spoofingEl.textContent = 'none'
            spoofingEl.style.color = '#0f0'
        }
    }
}

async function fetchMLPrediction(features: any): Promise<any> {
    try {
        const featureObj: any = {}
        const keys = ['imbalance', 'depthImbalance5', 'depthImbalance10', 'spreadBps', 
                      'bidSlope', 'askSlope', 'topBidSize', 'topAskSize', 
                      'totalBidDepth', 'totalAskDepth', 'spreadVol', 'imbalanceVol', 
                      'priceVol', 'imbalanceDelta', 'spreadDelta']
        
        keys.forEach(k => {
            if (features[k] !== undefined) {
                featureObj[k] = features[k]
            }
        })
        
        const response = await fetch(`${ML_SERVER_URL}/predict`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ features: featureObj })
        })
        
        if (!response.ok) return null
        
        const data = await response.json()
        if (data.predictions && data.predictions.length > 0) {
            const pred = data.predictions[0]
            return {
                direction: pred.direction,
                confidence: pred.confidence || 0.5,
                expectedReturnBps: pred.expectedReturnBps || 0,
                horizonSeconds: 5
            }
        }
        return null
    } catch (err) {
        return null
    }
}

function updateMLPrediction(prediction: any): void {
    const directionEl = document.getElementById('ml-direction')
    const confidenceEl = document.getElementById('ml-confidence')

    // support either a single prediction or an array of horizon predictions
    const preds = Array.isArray(prediction) ? prediction : [prediction]
    if (preds.length === 0) return

    // derive a consensus: majority of non-neutral predictions weighted by confidence
    const weighted = preds.reduce((acc: any, p: any) => {
        acc.score += (p.direction === 'up' ? 1 : p.direction === 'down' ? -1 : 0) * p.confidence
        acc.confidence += p.confidence
        return acc
    }, { score: 0, confidence: 0 })

    const consensusDir = weighted.score > 0.05 ? 'UP' : weighted.score < -0.05 ? 'DOWN' : 'NEUTRAL'

    // build summary string with horizon returns (show sign + one decimal bps)
    const horizonParts = preds.map((p: any) => {
        const bps = p.expectedReturnBps || 0
        const sign = bps > 0 ? '+' : ''
        return `${p.horizonSeconds}s:${sign}${bps.toFixed(2)}bps`
    })

    const overallConfidence = Math.min(1, weighted.confidence / preds.length || preds[0].confidence || 0)

    if (directionEl) {
        directionEl.textContent = consensusDir
        if (consensusDir === 'UP') {
            directionEl.style.color = '#00ff88'
        } else if (consensusDir === 'DOWN') {
            directionEl.style.color = '#ff4444'
        } else {
            directionEl.style.color = '#ffff00'
        }
        // also show the horizon summary in a small subtitle if available
        directionEl.title = horizonParts.join(', ')
    }

    if (confidenceEl) {
        confidenceEl.textContent = `${(overallConfidence * 100).toFixed(0)}%`
    }

    const horizonEl = document.getElementById('ml-horizon')
    if (horizonEl) {
        // try to display a concise horizon summary
        const horizons = preds.map((p: any) => p.horizonSeconds || 0).filter((h: number) => h > 0)
        if (horizons.length > 0) {
            const unique = Array.from(new Set(horizons)).sort((a: number, b: number) => a - b)
            horizonEl.textContent = `${unique.join('/')}s`
        } else {
            horizonEl.textContent = ''
        }
    }
}

function setupOrderBookHandlers(): void {
    orderBook?.on('update', (data: OrderBookSnapshot) => {
        updateCount++
        
        // populate historical buffer
        historicalBuffer.push({ ...data, timestamp: Date.now() })
        if (historicalBuffer.length > maxBufferSize) {
            historicalBuffer.shift()
        }
        
        // visualizer expects (bids, asks)
        visualizer.updateOrderBook(data.bids, data.asks)
        updateUI(data)
        analytics.update(data.bids, data.asks)
    })
    
    orderBook?.on('trades', (trades: Trade[]) => {
        trades.forEach((trade: Trade) => {
            logger.trade(trade.side, trade.price, trade.size)
            visualizer.spawnTradeParticle(trade.side)
        })
    })
}

function setupControls(): void {
    const toggleBtn = document.getElementById('toggle-connection') as HTMLButtonElement | null
    const rotateBtn = document.getElementById('toggle-rotation') as HTMLButtonElement | null
    const resetBtn = document.getElementById('reset-view') as HTMLButtonElement | null
    const exportBtn = document.getElementById('export-data') as HTMLButtonElement | null
    const symbolSelect = document.getElementById('symbol-select') as HTMLSelectElement | null
    const heatmapBtn = document.getElementById('toggle-heatmap') as HTMLButtonElement | null
    const volumeProfileBtn = document.getElementById('toggle-volume-profile') as HTMLButtonElement | null
    const audioBtn = document.getElementById('toggle-audio') as HTMLButtonElement | null
    const logBtn = document.getElementById('toggle-log') as HTMLButtonElement | null

    const viewBtns = document.querySelectorAll('.view-btn')
    viewBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const el = btn as HTMLElement
            const view = (el.dataset as DOMStringMap).view
            if (view) {
                visualizer.setView(view)
            }
        })
    })

    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            if (isConnected) {
                orderBook?.disconnect()
                toggleBtn.textContent = 'CONNECT'
                isConnected = false
                logger.event('disconnected from feed')
            } else {
                orderBook?.connect()
                toggleBtn.textContent = 'DISCONNECT'
                isConnected = true
                logger.event('connected to feed')
            }
        })
    }

    if (rotateBtn) {
        rotateBtn.addEventListener('click', () => {
            autoRotate = !autoRotate
            rotateBtn.textContent = autoRotate ? 'STOP ROTATE' : 'AUTO ROTATE'
        })
    }

    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            visualizer.resetCamera()
        })
    }

    if (exportBtn) {
        exportBtn.addEventListener('click', () => {
            const csv = analytics.exportData()
            const blob = new Blob([csv], { type: 'text/csv' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `orderbook_${Date.now()}.csv`
            a.click()
        })
    }

    // wire main-panel invert buttons (always visible)
    const invertXMainBtn = document.getElementById('invert-x-main') as HTMLButtonElement | null
    const invertYMainBtn = document.getElementById('invert-y-main') as HTMLButtonElement | null

    if (invertXMainBtn) {
        invertXMainBtn.textContent = visualizer.invertX ? 'LR INVERTED' : 'LR NORMAL'
        invertXMainBtn.addEventListener('click', () => {
            const newState = !visualizer.invertX
            visualizer.setInvertX(newState)
            invertXMainBtn.textContent = newState ? 'LR INVERTED' : 'LR NORMAL'
            const invertXBtn = document.getElementById('invert-x-btn') as HTMLButtonElement | null
            if (invertXBtn) invertXBtn.textContent = newState ? 'LR INVERTED' : 'LR NORMAL'
        })
    }

    if (invertYMainBtn) {
        invertYMainBtn.textContent = visualizer.invertY ? 'UD INVERTED' : 'UD NORMAL'
        invertYMainBtn.addEventListener('click', () => {
            const newState = !visualizer.invertY
            visualizer.setInvertY(newState)
            invertYMainBtn.textContent = newState ? 'UD INVERTED' : 'UD NORMAL'
            const invertYBtn = document.getElementById('invert-y-btn') as HTMLButtonElement | null
            if (invertYBtn) invertYBtn.textContent = newState ? 'UD INVERTED' : 'UD NORMAL'
        })
    }

    // ml feature export
    const exportMLBtn = document.getElementById('export-ml-features')
    if (exportMLBtn) {
        exportMLBtn.addEventListener('click', () => {
            const csv = mlFeatureBuilder.exportCSV()
            const blob = new Blob([csv], { type: 'text/csv' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `ml_features_${Date.now()}.csv`
            a.click()
            logger.info(`exported ${mlFeatureBuilder.getHistory().length} feature rows`)
        })
    }
    
    // correlation export
    const exportCorrBtn = document.getElementById('export-correlations')
    if (exportCorrBtn) {
        exportCorrBtn.addEventListener('click', () => {
            const summary = correlationAnalyzer.getSummary(5)
            const correlations = correlationAnalyzer.computeCorrelations(5, 10)
            
            const headers = ['feature', 'lag', 'correlation', 'p_value']
            const rows = correlations.map(c => 
                [c.feature, c.lag, c.correlation.toFixed(4), c.pValue.toFixed(4)].join(',')
            )
            const csv = [headers.join(','), ...rows].join('\n')
            
            const blob = new Blob([csv], { type: 'text/csv' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `correlations_${Date.now()}.csv`
            a.click()
            
            logger.info(`exported ${correlations.length} correlation results`)
            logger.info(`top correlation: ${summary.topCorrelations[0].feature} @ lag ${summary.topCorrelations[0].lag}: ${summary.topCorrelations[0].correlation.toFixed(3)}`)
        })
    }
    
    // custom pair input toggle
    const customPairInput = document.getElementById('custom-pair-input')
    const customPairField = document.getElementById('custom-pair') as HTMLInputElement | null
    const applyCustomPairBtn = document.getElementById('apply-custom-pair')
    
    if (symbolSelect) {
        symbolSelect.addEventListener('change', (e) => {
            const target = e.target as HTMLSelectElement
            if (target.value === 'custom') {
                if (customPairInput) customPairInput.style.display = 'block'
            } else {
                if (customPairInput) customPairInput.style.display = 'none'
                // reconnect with new symbol
                if (isConnected) {
                    orderBook?.disconnect()
                }
                const exchangeSelect = document.getElementById('exchange-select') as HTMLSelectElement
                currentExchange = (exchangeSelect?.value || 'coinbase') as Exchange
                
                orderBook = createExchange(currentExchange, target.value)
                setupOrderBookHandlers()
                if (isConnected) {
                    orderBook.connect()
                }
            }
        })
    }
    
    if (applyCustomPairBtn && customPairField) {
        applyCustomPairBtn.addEventListener('click', () => {
            const customPair = customPairField.value.trim().toUpperCase()
            if (!customPair) {
                logger.warn('empty custom pair')
                return
            }
            
            if (isConnected) {
                orderBook?.disconnect()
            }
            
            const exchangeSelect = document.getElementById('exchange-select') as HTMLSelectElement
            currentExchange = (exchangeSelect?.value || 'coinbase') as Exchange
            
            orderBook = createExchange(currentExchange, customPair)
            setupOrderBookHandlers()
            
            if (isConnected) {
                orderBook.connect()
            }
            
            logger.info(`switched to custom pair: ${customPair}`)
        })
    }
    
    // exchange switcher
    const exchangeSelect = document.getElementById('exchange-select') as HTMLSelectElement | null
    if (exchangeSelect) {
        exchangeSelect.addEventListener('change', (e) => {
            const target = e.target as HTMLSelectElement
            currentExchange = target.value as Exchange
            
            if (isConnected) {
                orderBook?.disconnect()
            }
            
            const symbolSelect = document.getElementById('symbol-select') as HTMLSelectElement
            const symbol = symbolSelect?.value === 'custom' ? 
                (customPairField?.value.trim().toUpperCase() || 'BTC-USD') : 
                symbolSelect?.value || 'BTC-USD'
            
            orderBook = createExchange(currentExchange, symbol)
            setupOrderBookHandlers()
            
            if (isConnected) {
                orderBook.connect()
            }
            
            logger.info(`switched to ${currentExchange} ${symbol}`)
        })
    }
    
    // create replay from buffer
    const createReplayBtn = document.getElementById('create-replay')
    if (createReplayBtn) {
        createReplayBtn.addEventListener('click', () => {
            if (historicalBuffer.length < 10) {
                logger.warn('not enough data for replay (need at least 10 seconds)')
                return
            }
            
            const eventName = `custom_${Date.now()}`
            const symbol = (symbolSelect?.value === 'custom' ? customPairField?.value : symbolSelect?.value) || 'BTC-USD'
            
            replaySystem.addCustomEvent({
                name: eventName,
                symbol: symbol,
                date: new Date().toISOString().split('T')[0],
                description: `custom replay from live feed (${historicalBuffer.length}s)`,
                data: [...historicalBuffer]
            })
            
            logger.info(`saved replay: ${historicalBuffer.length} snapshots`)
        })
    }

    if (symbolSelect) {
        symbolSelect.addEventListener('change', (e) => {
            const target = e.target as HTMLSelectElement
            if (isConnected) {
                orderBook?.disconnect()
            }
            const exchangeSelect = document.getElementById('exchange-select') as HTMLSelectElement
            currentExchange = (exchangeSelect?.value || 'coinbase') as Exchange
            
            orderBook = createExchange(currentExchange, target.value)
            orderBook.on('update', (data: OrderBookSnapshot) => {
                updateCount++
                analytics.update(data.bids, data.asks)
                updateUI(data)
                updateAnalytics()
                visualizer.updateOrderBook(data.bids, data.asks)
                
                // store in historical buffer
                historicalBuffer.push({
                    ...data,
                    timestamp: Date.now()
                })
                if (historicalBuffer.length > maxBufferSize) {
                    historicalBuffer.shift()
                }
            })
            orderBook.on('trades', (trades: Trade[]) => {
                trades.forEach(trade => {
                    logger.trade(trade.side, trade.price, trade.size)
                    visualizer.spawnTradeParticle(trade.side)
                })
            })
            if (isConnected) {
                orderBook.connect()
            }
        })
    }
    
    // new feature toggles
    let heatmapEnabled = true
    let volumeProfileEnabled = true
    
    if (heatmapBtn) {
        heatmapBtn.addEventListener('click', () => {
            heatmapEnabled = !heatmapEnabled
            visualizer.heatmapGroup.visible = heatmapEnabled
            heatmapBtn.textContent = heatmapEnabled ? 'HEATMAP ON' : 'HEATMAP OFF'
        })
    }

    // heatmap control sliders
    const heatmapIntensityEl = document.getElementById('heatmap-intensity') as HTMLInputElement | null
    const heatmapDecayEl = document.getElementById('heatmap-decay') as HTMLInputElement | null
    const heatmapIntensityVal = document.getElementById('heatmap-intensity-val')
    const heatmapDecayVal = document.getElementById('heatmap-decay-val')
    if (heatmapIntensityEl) {
        visualizer.setHeatmapIntensity(parseInt(heatmapIntensityEl.value, 10))
        if (heatmapIntensityVal) heatmapIntensityVal.textContent = heatmapIntensityEl.value
        heatmapIntensityEl.addEventListener('input', (e) => {
            const v = parseInt((e.target as HTMLInputElement).value, 10)
            visualizer.setHeatmapIntensity(v)
            if (heatmapIntensityVal) heatmapIntensityVal.textContent = String(v)
        })
    }
    if (heatmapDecayEl) {
        visualizer.setHeatmapDecay(parseInt(heatmapDecayEl.value, 10))
        if (heatmapDecayVal) heatmapDecayVal.textContent = (parseInt(heatmapDecayEl.value, 10) / 1000).toFixed(3)
        heatmapDecayEl.addEventListener('input', (e) => {
            const v = parseInt((e.target as HTMLInputElement).value, 10)
            visualizer.setHeatmapDecay(v)
            if (heatmapDecayVal) heatmapDecayVal.textContent = (v / 1000).toFixed(3)
        })
    }
    
    if (volumeProfileBtn) {
        volumeProfileBtn.addEventListener('click', () => {
            volumeProfileEnabled = !volumeProfileEnabled
            visualizer.volumeProfileGroup.visible = volumeProfileEnabled
            volumeProfileBtn.textContent = volumeProfileEnabled ? 'VOL PROFILE ON' : 'VOL PROFILE OFF'
        })
    }

    if (audioBtn) {
        audioBtn.addEventListener('click', () => {
            const newState = !visualizer.audioEnabled
            visualizer.toggleAudio(newState)
            audioBtn.textContent = newState ? 'AUDIO ON' : 'AUDIO OFF'
        })
    }

    if (logBtn) {
        let logVisible = false
        logBtn.addEventListener('click', () => {
            logVisible = !logVisible
            const logPanel = document.getElementById('event-log')
            if (logPanel) {
                logPanel.classList.toggle('visible', logVisible)
            }
            logBtn.textContent = logVisible ? 'LOG ON' : 'LOG OFF'
            logger.toggle(logVisible)
        })
    }

    // input controls: sensitivity and invert toggles
    const sensitivityEl = document.getElementById('drag-sensitivity') as HTMLInputElement | null
    const sensitivityValEl = document.getElementById('drag-sensitivity-val')
    const invertXBtn = document.getElementById('invert-x-btn') as HTMLButtonElement | null
    const invertYBtn = document.getElementById('invert-y-btn') as HTMLButtonElement | null

    if (sensitivityEl) {
        // initialize
        visualizer.setDragSensitivity(parseFloat(sensitivityEl.value))
        if (sensitivityValEl) sensitivityValEl.textContent = parseFloat(sensitivityEl.value).toFixed(1)
        sensitivityEl.addEventListener('input', (e) => {
            const v = parseFloat((e.target as HTMLInputElement).value)
            visualizer.setDragSensitivity(v)
            if (sensitivityValEl) sensitivityValEl.textContent = v.toFixed(1)
        })
    }

    if (invertXBtn) {
        // default according to visualizer default
        invertXBtn.textContent = visualizer.invertX ? 'LR INVERTED' : 'LR NORMAL'
        invertXBtn.addEventListener('click', () => {
            const newState = !visualizer.invertX
            visualizer.setInvertX(newState)
            invertXBtn.textContent = newState ? 'LR INVERTED' : 'LR NORMAL'
        })
    }

    if (invertYBtn) {
        invertYBtn.textContent = visualizer.invertY ? 'UD INVERTED' : 'UD NORMAL'
        invertYBtn.addEventListener('click', () => {
            const newState = !visualizer.invertY
            visualizer.setInvertY(newState)
            invertYBtn.textContent = newState ? 'UD INVERTED' : 'UD NORMAL'
        })
    }
}

function animate(): void {
    requestAnimationFrame(animate)
    
    perfMonitor.startFrame()
    
    if (autoRotate) {
        visualizer.rotateScene(0.002)
    }
    
    perfMonitor.startRender()
    visualizer.render()
    perfMonitor.endRender()
    
    // log performance warnings occasionally
    if (updateCount % 60 === 0) {
        const warnings = perfMonitor.getPerformanceWarnings()
        warnings.forEach(w => logger.warn(w))
    }
}

window.addEventListener('resize', () => {
    visualizer.onWindowResize()
})

init()
