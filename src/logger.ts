export type LogLevel = 'info' | 'warn' | 'error' | 'trade' | 'event'

export interface LogEntry {
    timestamp: number
    level: LogLevel
    message: string
    data?: any
}

export class EventLogger {
    private logs: LogEntry[]
    private maxLogs: number
    private logContainer: HTMLElement | null
    private enabled: boolean
    private visibleLevels: Set<LogLevel>
    private consoleOutput: boolean
    private recentSoundCache: Map<string, number>
    private soundDedupeWindow: number
    
    constructor(maxLogs = 100) {
        this.logs = []
        this.maxLogs = maxLogs
        this.logContainer = null
        this.enabled = true
        this.visibleLevels = new Set(['info', 'trade'])
        this.consoleOutput = false
        this.recentSoundCache = new Map()
        this.soundDedupeWindow = 500 // ms
    }
    
    setContainer(container: HTMLElement): void {
        this.logContainer = container
    }
    
    log(level: LogLevel, message: string, data?: any): void {
        if (!this.enabled) return
        
        const entry: LogEntry = {
            timestamp: Date.now(),
            level,
            message,
            data
        }
        
        this.logs.push(entry)
        
        if (this.logs.length > this.maxLogs) {
            this.logs.shift()
        }
        
        // update UI only for configured visible levels
        if (this.visibleLevels.has(level)) {
            this.updateUI(entry)
        }
        
        if (this.consoleOutput) {
            const prefix = `[${level.toUpperCase()}]`
            if (level === 'error') {
                console.error(prefix, message, data)
            } else if (level === 'warn') {
                console.warn(prefix, message, data)
            } else {
                console.log(prefix, message, data)
            }
        }
    }
    
    info(message: string, data?: any): void {
        this.log('info', message, data)
    }
    
    warn(message: string, data?: any): void {
        this.log('warn', message, data)
    }
    
    error(message: string, data?: any): void {
        this.log('error', message, data)
    }
    
    trade(side: string, price: number, quantity: number): void {
        this.log('trade', `${side} ${quantity.toFixed(4)} @ ${price.toFixed(2)}`, { side, price, quantity })
    }
    
    event(message: string, data?: any): void {
        this.log('event', message, data)
    }
    
    private updateUI(entry: LogEntry): void {
        if (!this.logContainer) return
        
        const logLine = document.createElement('div')
        logLine.className = `log-entry log-${entry.level}`
        
        const time = new Date(entry.timestamp).toLocaleTimeString('en-US', { 
            hour12: false, 
            hour: '2-digit', 
            minute: '2-digit', 
            second: '2-digit'
        })
        
        logLine.textContent = `${time} [${entry.level.toUpperCase()}] ${entry.message}`
        
        this.logContainer.insertBefore(logLine, this.logContainer.firstChild)
        
        // keep max 50 visible logs
        while (this.logContainer.children.length > 50) {
            this.logContainer.removeChild(this.logContainer.lastChild!)
        }
    }
    
    clear(): void {
        this.logs = []
        if (this.logContainer) {
            this.logContainer.innerHTML = ''
        }
    }
    
    toggle(enabled: boolean): void {
        this.enabled = enabled
    }

    setVisibleLevels(levels: LogLevel[]): void {
        this.visibleLevels = new Set(levels)
    }

    setConsoleOutput(enabled: boolean): void {
        this.consoleOutput = enabled
    }

    sound(message: string, data?: any): void {
        // always store the underlying event in the logs
        this.log('event', message, data)

        // dedupe SOUND UI entries to avoid spam. we key on message+data
        let key: string
        try {
            key = message + '|' + (data === undefined ? '' : JSON.stringify(data))
        } catch (e) {
            key = message + '|' + String(data)
        }

        const now = Date.now()
        const last = this.recentSoundCache.get(key)
        if (last && (now - last) < this.soundDedupeWindow) {
            // skip creating a duplicate SOUND UI line
            return
        }

        this.recentSoundCache.set(key, now)

        // also display as info so user sees sound triggers
        if (this.logContainer) {
            const line = document.createElement('div')
            line.className = 'log-entry log-info'
            const time = new Date().toLocaleTimeString()
            line.textContent = `${time} [SOUND] ${message}`
            this.logContainer.insertBefore(line, this.logContainer.firstChild)

            // keep max 50 visible logs
            while (this.logContainer.children.length > 50) {
                this.logContainer.removeChild(this.logContainer.lastChild!)
            }
        }
    }

    setSoundDedupeWindow(ms: number): void {
        this.soundDedupeWindow = Math.max(0, Math.floor(ms))
    }
    
    getLogs(): LogEntry[] {
        return [...this.logs]
    }
    
    getStats(): { total: number, byLevel: Record<LogLevel, number> } {
        const byLevel: Record<LogLevel, number> = {
            info: 0,
            warn: 0,
            error: 0,
            trade: 0,
            event: 0
        }
        
        this.logs.forEach(log => {
            byLevel[log.level]++
        })
        
        return {
            total: this.logs.length,
            byLevel
        }
    }
}

export const logger = new EventLogger()
