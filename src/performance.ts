export interface PerformanceMetrics {
    fps: number
    frameTime: number
    updateTime: number
    renderTime: number
    memoryUsage?: number
}

export class PerformanceMonitor {
    private frameCount: number
    private lastTime: number
    private fps: number
    private frameTimes: number[]
    private maxFrameTimes: number
    private updateStartTime: number
    private renderStartTime: number
    private metrics: PerformanceMetrics
    
    constructor() {
        this.frameCount = 0
        this.lastTime = performance.now()
        this.fps = 0
        this.frameTimes = []
        this.maxFrameTimes = 60
        this.updateStartTime = 0
        this.renderStartTime = 0
        this.metrics = {
            fps: 0,
            frameTime: 0,
            updateTime: 0,
            renderTime: 0
        }
    }
    
    startFrame(): void {
        const now = performance.now()
        const delta = now - this.lastTime
        
        this.frameTimes.push(delta)
        if (this.frameTimes.length > this.maxFrameTimes) {
            this.frameTimes.shift()
        }
        
        // calculate fps every second
        this.frameCount++
        if (delta >= 1000) {
            this.fps = Math.round((this.frameCount * 1000) / delta)
            this.frameCount = 0
            this.lastTime = now
        }
        
        const avgFrameTime = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length
        
        this.metrics.fps = this.fps
        this.metrics.frameTime = avgFrameTime
    }
    
    startUpdate(): void {
        this.updateStartTime = performance.now()
    }
    
    endUpdate(): void {
        this.metrics.updateTime = performance.now() - this.updateStartTime
    }
    
    startRender(): void {
        this.renderStartTime = performance.now()
    }
    
    endRender(): void {
        this.metrics.renderTime = performance.now() - this.renderStartTime
    }
    
    getMetrics(): PerformanceMetrics {
        // get memory usage if available
        const perf = performance as any
        if (perf.memory) {
            this.metrics.memoryUsage = Math.round(perf.memory.usedJSHeapSize / 1048576)
        }
        
        return { ...this.metrics }
    }
    
    isPerformanceGood(): boolean {
        return this.fps >= 30
    }
    
    getPerformanceWarnings(): string[] {
        const warnings: string[] = []
        
        if (this.fps < 30) {
            warnings.push(`low fps: ${this.fps}`)
        }
        
        if (this.metrics.frameTime > 33) {
            warnings.push(`high frame time: ${this.metrics.frameTime.toFixed(1)}ms`)
        }
        
        if (this.metrics.updateTime > 10) {
            warnings.push(`slow update: ${this.metrics.updateTime.toFixed(1)}ms`)
        }
        
        if (this.metrics.renderTime > 16) {
            warnings.push(`slow render: ${this.metrics.renderTime.toFixed(1)}ms`)
        }
        
        return warnings
    }
}

export const perfMonitor = new PerformanceMonitor()
