import * as THREE from 'three'
import { logger } from './logger.js'
import type { OrderBookLevel } from './types'

export class OrderBookVisualizer {
    container: HTMLElement
    scene: THREE.Scene
    camera: THREE.PerspectiveCamera
    renderer: THREE.WebGLRenderer
    bidBars: THREE.Mesh[]
    askBars: THREE.Mesh[]
    maxLevels: number
    historyDepth: number
    orderBookHistory: any[]
    tradeParticles: any[]
    liquidityWalls: THREE.Mesh[]
    bidGroup!: THREE.Group
    askGroup!: THREE.Group
    historicalGroup!: THREE.Group
    particleSystem!: THREE.Points
    particleVelocities!: any[]
    mouse: THREE.Vector2
    isDragging: boolean
    previousMouse: THREE.Vector2
    cameraTarget: THREE.Vector3
    currentRotation: number
    targetRotation: number
    heatmapGroup!: THREE.Group
    heatmapData: Map<number, number>
    volumeProfileGroup!: THREE.Group
    audioContext: AudioContext | null
    audioEnabled: boolean
    keys: { [key: string]: boolean }
    cameraVelocity: THREE.Vector3
    movementSpeed: number
    lastUpdateTime: number
    updateThrottle: number
    frameSkip: number
    currentFrame: number

    // new input tuning
    dragSensitivity: number
    invertX: boolean
    invertY: boolean

    constructor(container: HTMLElement) {
        this.container = container
        this.scene = new THREE.Scene()
        this.camera = new THREE.PerspectiveCamera(
            75,
            window.innerWidth / window.innerHeight,
            0.1,
            1000
        )
        
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
        this.renderer.setSize(window.innerWidth, window.innerHeight)
        this.renderer.setPixelRatio(window.devicePixelRatio)
        this.renderer.setClearColor(0x000000, 1)
        this.container.appendChild(this.renderer.domElement)
        
        this.bidBars = []
        this.askBars = []
        this.maxLevels = 20
        this.historyDepth = 30
        this.orderBookHistory = []
        this.tradeParticles = []
        this.liquidityWalls = []
        this.heatmapData = new Map()
        this.audioContext = null
        this.audioEnabled = false
        
        this.keys = {}
        this.cameraVelocity = new THREE.Vector3(0, 0, 0)
        this.movementSpeed = 0.5
        this.lastUpdateTime = Date.now()
        this.updateThrottle = 50
        this.frameSkip = 2
        this.currentFrame = 0

        // input defaults. inverted compared to previous behaviour by default
        this.dragSensitivity = 1.0
        this.invertX = true
        this.invertY = true

        this.setupLights()
        this.setupCamera()
        this.setupGrid()
        this.createOrderBookMesh()
        this.createHistoricalSurface()
        this.setupInteraction()
        this.setupParticleSystem()
        this.createHeatmapOverlay()
        this.createVolumeProfile()
        this.setupKeyboardControls()
        
        this.mouse = new THREE.Vector2()
        this.isDragging = false
        this.previousMouse = new THREE.Vector2()
        this.cameraTarget = new THREE.Vector3(0, 0, 0)
        this.currentRotation = 0
        this.targetRotation = 0
    }
    
    setupLights() {
        const ambient = new THREE.AmbientLight(0x404040, 1.5)
        this.scene.add(ambient)
        
        const directional = new THREE.DirectionalLight(0xffffff, 0.8)
        directional.position.set(5, 10, 7.5)
        directional.castShadow = true
        this.scene.add(directional)
        
        const pointLight1 = new THREE.PointLight(0x00ff88, 1.2, 50)
        pointLight1.position.set(-15, 8, 0)
        this.scene.add(pointLight1)
        
        const pointLight2 = new THREE.PointLight(0xff4444, 1.2, 50)
        pointLight2.position.set(15, 8, 0)
        this.scene.add(pointLight2)
        
        const rimLight = new THREE.PointLight(0x4444ff, 0.5, 100)
        rimLight.position.set(0, -5, -20)
        this.scene.add(rimLight)
    }
    
    setupCamera() {
        this.camera.position.set(0, 18, 30)
        this.camera.lookAt(0, 0, 0)
    }
    
    setupGrid() {
        const gridHelper = new THREE.GridHelper(50, 50, 0x00ff00, 0x003300)
        gridHelper.position.y = -0.1
        gridHelper.material.opacity = 0.3
        gridHelper.material.transparent = true
        this.scene.add(gridHelper)
        
        const axesHelper = new THREE.AxesHelper(15)
        this.scene.add(axesHelper)
    }
    
    createOrderBookMesh() {
        this.bidGroup = new THREE.Group()
        this.askGroup = new THREE.Group()
        
        for (let i = 0; i < this.maxLevels; i++) {
            const bidGeometry = new THREE.BoxGeometry(0.5, 1, 0.5)
            const bidMaterial = new THREE.MeshPhongMaterial({
                color: 0x00ff88,
                emissive: 0x00ff88,
                emissiveIntensity: 0.3,
                transparent: true,
                opacity: 0.85,
                shininess: 100
            })
            const bidBar = new THREE.Mesh(bidGeometry, bidMaterial)
            bidBar.position.x = -i * 0.6 - 2
            bidBar.castShadow = true
            this.bidBars.push(bidBar)
            this.bidGroup.add(bidBar)
            
            const askGeometry = new THREE.BoxGeometry(0.5, 1, 0.5)
            const askMaterial = new THREE.MeshPhongMaterial({
                color: 0xff4444,
                emissive: 0xff4444,
                emissiveIntensity: 0.3,
                transparent: true,
                opacity: 0.85,
                shininess: 100
            })
            const askBar = new THREE.Mesh(askGeometry, askMaterial)
            askBar.position.x = i * 0.6 + 2
            askBar.castShadow = true
            this.askBars.push(askBar)
            this.askGroup.add(askBar)
        }
        
        this.scene.add(this.bidGroup)
        this.scene.add(this.askGroup)
    }
    
    createHistoricalSurface() {
        this.historicalGroup = new THREE.Group()
        this.historicalGroup.position.z = -5
        this.scene.add(this.historicalGroup)
    }
    
    setupParticleSystem() {
        const particleGeometry = new THREE.BufferGeometry()
        const particleCount = 100
        const positions = new Float32Array(particleCount * 3)
        const colors = new Float32Array(particleCount * 3)
        const velocities = []
        
        for (let i = 0; i < particleCount; i++) {
            positions[i * 3] = (Math.random() - 0.5) * 20
            positions[i * 3 + 1] = Math.random() * 15
            positions[i * 3 + 2] = (Math.random() - 0.5) * 10
            
            colors[i * 3] = Math.random()
            colors[i * 3 + 1] = Math.random()
            colors[i * 3 + 2] = Math.random()
            
            velocities.push({
                x: (Math.random() - 0.5) * 0.1,
                y: (Math.random() - 0.5) * 0.1,
                z: (Math.random() - 0.5) * 0.1
            })
        }
        
        particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
        particleGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
        
        const particleMaterial = new THREE.PointsMaterial({
            size: 0.3,
            vertexColors: true,
            transparent: true,
            opacity: 0.6,
            blending: THREE.AdditiveBlending
        })
        
        this.particleSystem = new THREE.Points(particleGeometry, particleMaterial)
        this.particleVelocities = velocities
        this.particleSystem.visible = false
        this.scene.add(this.particleSystem)
    }
    
    updateOrderBook(bids: OrderBookLevel[], asks: OrderBookLevel[]): void {
        if (!bids || !asks) return
        
        this.orderBookHistory.push({
            bids: [...bids],
            asks: [...asks],
            timestamp: Date.now()
        })
        
        if (this.orderBookHistory.length > this.historyDepth) {
            this.orderBookHistory.shift()
        }
        
    // calculate max quantities using only the visible top N levels so deep-book outliers
    // don't collapse the visual scale.
    const visibleBids = bids.slice(0, this.maxLevels)
    const visibleAsks = asks.slice(0, this.maxLevels)
    const maxBidQty = Math.max(...visibleBids.map(b => b.quantity), 1)
    const maxAskQty = Math.max(...visibleAsks.map(a => a.quantity), 1)
    const maxQty = Math.max(maxBidQty, maxAskQty)
        
        bids.slice(0, this.maxLevels).forEach((bid: OrderBookLevel, i: number) => {
            if (this.bidBars[i]) {
                const targetHeight = (bid.quantity / maxQty) * 12
                const currentHeight = this.bidBars[i].scale.y
                const newHeight = currentHeight + (targetHeight - currentHeight) * 0.3
                this.bidBars[i].scale.y = newHeight
                this.bidBars[i].position.y = newHeight / 2
                const mat = this.bidBars[i].material as THREE.MeshPhongMaterial
                if (bid.quantity > maxQty * 0.7) {
                    mat.emissiveIntensity = 0.6
                    this.highlightLiquidityWall(this.bidBars[i], 'bid')
                } else {
                    mat.emissiveIntensity = 0.3
                }
            }
        })
        asks.slice(0, this.maxLevels).forEach((ask: OrderBookLevel, i: number) => {
            if (this.askBars[i]) {
                const targetHeight = (ask.quantity / maxQty) * 12
                const currentHeight = this.askBars[i].scale.y
                const newHeight = currentHeight + (targetHeight - currentHeight) * 0.3
                this.askBars[i].scale.y = newHeight
                this.askBars[i].position.y = newHeight / 2
                const mat = this.askBars[i].material as THREE.MeshPhongMaterial
                if (ask.quantity > maxQty * 0.7) {
                    mat.emissiveIntensity = 0.6
                    this.highlightLiquidityWall(this.askBars[i], 'ask')
                } else {
                    mat.emissiveIntensity = 0.3
                }
            }
        })
        
        this.updateHistoricalSurface()
        this.calculateImbalance(bids, asks)
        this.updateHeatmap(bids, asks)
        this.updateVolumeProfile(bids, asks)
    }
    
    highlightLiquidityWall(bar: THREE.Mesh, side: string): void {
        const existingWall = this.liquidityWalls.find((w: any) => w.bar === bar)
        if (existingWall) {
            (existingWall as any).intensity = 1
            return
        }
        
        const ringGeometry = new THREE.RingGeometry(0.3, 0.5, 32)
        const ringMaterial = new THREE.MeshBasicMaterial({
            color: side === 'bid' ? 0x00ff88 : 0xff4444,
            transparent: true,
            opacity: 0.5,
            side: THREE.DoubleSide
        })
        const ring = new THREE.Mesh(ringGeometry, ringMaterial)
        ring.position.copy(bar.position)
        ring.position.y = 0.1
        ring.rotation.x = Math.PI / 2
        
        this.scene.add(ring)
        this.liquidityWalls.push({ bar, ring, intensity: 1 } as any)
        
        // audio feedback for large orders
        this.playLiquidityWallSound()
    }
    
    updateHistoricalSurface() {
        this.currentFrame++
        if (this.currentFrame % this.frameSkip !== 0) return
        
        while (this.historicalGroup.children.length > 0) {
            this.historicalGroup.remove(this.historicalGroup.children[0])
        }
        
        if (this.orderBookHistory.length < 2) return
        
        for (let t = 0; t < this.orderBookHistory.length - 1; t += 2) {
            const snapshot = this.orderBookHistory[t]
            const alpha = t / this.orderBookHistory.length
            const zPos = -t * 0.3
            snapshot.bids.slice(0, 10).forEach((bid: OrderBookLevel, i: number) => {
                const geometry = new THREE.BoxGeometry(0.3, 0.1, 0.2)
                const material = new THREE.MeshBasicMaterial({
                    color: 0x00ff88,
                    transparent: true,
                    opacity: alpha * 0.2
                })
                const mesh = new THREE.Mesh(geometry, material)
                mesh.position.set(-i * 0.6 - 2, bid.quantity * 0.1, zPos)
                this.historicalGroup.add(mesh)
            })
            snapshot.asks.slice(0, 10).forEach((ask: OrderBookLevel, i: number) => {
                const geometry = new THREE.BoxGeometry(0.3, 0.1, 0.2)
                const material = new THREE.MeshBasicMaterial({
                    color: 0xff4444,
                    transparent: true,
                    opacity: alpha * 0.2
                })
                const mesh = new THREE.Mesh(geometry, material)
                mesh.position.set(i * 0.6 + 2, ask.quantity * 0.1, zPos)
                this.historicalGroup.add(mesh)
            })
        }
    }
    
    calculateImbalance(bids: OrderBookLevel[], asks: OrderBookLevel[]): void {
        const bidVolume = bids.reduce((sum: number, b) => sum + b.quantity, 0)
        const askVolume = asks.reduce((sum: number, a) => sum + a.quantity, 0)
        const imbalance = (bidVolume - askVolume) / (bidVolume + askVolume)
        
        const bgColor = imbalance > 0 
            ? new THREE.Color(0x001100).lerp(new THREE.Color(0x00ff00), Math.abs(imbalance))
            : new THREE.Color(0x110000).lerp(new THREE.Color(0xff0000), Math.abs(imbalance))
        
        this.scene.fog = new THREE.Fog(bgColor, 20, 100)
    }
    
    spawnTradeParticle(side: string): void {
        if (this.tradeParticles.length > 50) return
        
        const geometry = new THREE.SphereGeometry(0.2, 8, 8)
        const material = new THREE.MeshBasicMaterial({
            color: side === 'buy' ? 0x00ff88 : 0xff4444,
            transparent: true,
            opacity: 1
        })
        const particle = new THREE.Mesh(geometry, material) as THREE.Mesh & { velocity?: { x: number, y: number, z: number }, life?: number }
        particle.position.set(
            side === 'buy' ? -10 : 10,
            5 + Math.random() * 3,
            Math.random() * 2 - 1
        )
        particle.velocity = {
            x: side === 'buy' ? 0.5 : -0.5,
            y: -0.1,
            z: (Math.random() - 0.5) * 0.2
        }
        particle.life = 1.0
        this.scene.add(particle)
        this.tradeParticles.push(particle)
        
        // audio feedback
        this.playTradeSound(side, Math.random() * 100)
    }
    
    updateParticles() {
        this.tradeParticles.forEach((particle: any, index: number) => {
            particle.position.x += particle.velocity.x
            particle.position.y += particle.velocity.y
            particle.position.z += particle.velocity.z
            particle.velocity.y -= 0.01
            particle.life -= 0.02
            particle.material.opacity = particle.life
            if (particle.life <= 0) {
                this.scene.remove(particle)
                this.tradeParticles.splice(index, 1)
            }
        })
        this.liquidityWalls.forEach((wall: any, index: number) => {
            wall.intensity *= 0.95
            wall.ring.material.opacity = wall.intensity * 0.5
            wall.ring.scale.x = 1 + (1 - wall.intensity) * 0.5
            wall.ring.scale.y = 1 + (1 - wall.intensity) * 0.5
            if (wall.intensity < 0.1) {
                this.scene.remove(wall.ring)
                this.liquidityWalls.splice(index, 1)
            }
        })
    }
    
    setupInteraction() {
        // allow grabbing and rotation across both axes
        this.renderer.domElement.style.cursor = 'grab'

        this.renderer.domElement.addEventListener('mousedown', (e) => {
            this.isDragging = true
            this.previousMouse.set(e.clientX, e.clientY)
            try { (e.target as HTMLElement).style.cursor = 'grabbing' } catch (e) {}
        })
        
        this.renderer.domElement.addEventListener('mousemove', (e) => {
            if (this.isDragging) {
                let deltaX = e.clientX - this.previousMouse.x
                let deltaY = e.clientY - this.previousMouse.y

                // apply inversion and sensitivity
                const sens = Math.max(0.01, this.dragSensitivity)
                const sx = (this.invertX ? -1 : 1) * sens
                const sy = (this.invertY ? -1 : 1) * sens
                deltaX *= sx
                deltaY *= sy

                // compute current spherical coordinates
                const radius = this.camera.position.length()
                let theta = Math.atan2(this.camera.position.x, this.camera.position.z)
                let phi = Math.acos(this.camera.position.y / radius)

                // update angles based on mouse movement
                const newTheta = theta + deltaX * 0.01
                const newPhi = Math.max(0.05, Math.min(Math.PI - 0.05, phi + deltaY * 0.01))

                // apply new camera position from spherical coords
                this.camera.position.y = radius * Math.cos(newPhi)
                const horizontalRadius = radius * Math.sin(newPhi)
                this.camera.position.x = horizontalRadius * Math.sin(newTheta)
                this.camera.position.z = horizontalRadius * Math.cos(newTheta)

                this.camera.lookAt(this.cameraTarget)
                this.previousMouse.set(e.clientX, e.clientY)
            }
        })

        // stop dragging when mouse released anywhere
        window.addEventListener('mouseup', () => {
            this.isDragging = false
            try { this.renderer.domElement.style.cursor = 'grab' } catch (e) {}
        })

        // also stop on leave to avoid stuck dragging
        this.renderer.domElement.addEventListener('mouseleave', () => {
            this.isDragging = false
            try { this.renderer.domElement.style.cursor = 'grab' } catch (e) {}
        })
        
        // zoom via wheel
        this.renderer.domElement.addEventListener('wheel', (e) => {
            e.preventDefault()
            // invert vertical (wheel) also controlled by invertY
            // flipped sign here so zoom direction is inverted from previous behavior
            const delta = e.deltaY * 0.01 * (this.invertY ? 1 : -1) * Math.max(0.01, this.dragSensitivity)
            const distance = this.camera.position.length()
            const newDistance = Math.max(15, Math.min(60, distance + delta))
            this.camera.position.multiplyScalar(newDistance / distance)
        }, { passive: false })
    }

    // new setters for UI wiring
    setDragSensitivity(v: number): void {
        this.dragSensitivity = Math.max(0.01, v)
    }

    setInvertX(v: boolean): void {
        this.invertX = v
    }

    setInvertY(v: boolean): void {
        this.invertY = v
    }
    
    setupKeyboardControls(): void {
        window.addEventListener('keydown', (e) => {
            this.keys[e.key.toLowerCase()] = true
            if (e.key === 'Shift') this.keys['shift'] = true
            if (e.key === ' ') {
                this.keys['space'] = true
                e.preventDefault()
            }
        })
        
        window.addEventListener('keyup', (e) => {
            this.keys[e.key.toLowerCase()] = false
            if (e.key === 'Shift') this.keys['shift'] = false
            if (e.key === ' ') this.keys['space'] = false
        })
    }
    
    updateCameraMovement(): void {
        const forward = new THREE.Vector3()
        const right = new THREE.Vector3()
        
        this.camera.getWorldDirection(forward)
        forward.y = 0
        forward.normalize()
        
        right.crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize()
        
        this.cameraVelocity.set(0, 0, 0)
        
        if (this.keys['w']) this.cameraVelocity.add(forward.multiplyScalar(this.movementSpeed))
        if (this.keys['s']) this.cameraVelocity.add(forward.multiplyScalar(-this.movementSpeed))
        if (this.keys['a']) this.cameraVelocity.add(right.multiplyScalar(-this.movementSpeed))
        if (this.keys['d']) this.cameraVelocity.add(right.multiplyScalar(this.movementSpeed))
        if (this.keys['q'] || this.keys['shift']) this.cameraVelocity.y = -this.movementSpeed
        if (this.keys['e'] || this.keys['space']) this.cameraVelocity.y = this.movementSpeed
        
        this.camera.position.add(this.cameraVelocity)
        this.cameraTarget.add(this.cameraVelocity)
        this.camera.lookAt(this.cameraTarget)
    }
    
    setView(preset: string): void {
        const views: Record<string, { pos: [number, number, number], target: [number, number, number] }> = {
            default: { pos: [0, 18, 30], target: [0, 0, 0] },
            top: { pos: [0, 40, 0.1], target: [0, 0, 0] },
            side: { pos: [40, 10, 0], target: [0, 0, 0] },
            cinematic: { pos: [-20, 25, 35], target: [0, 5, 0] }
        }
        
        const view = views[preset] || views.default
        this.animateCamera(
            new THREE.Vector3(...view.pos),
            new THREE.Vector3(...view.target)
        )
    }
    
    animateCamera(targetPos: THREE.Vector3, targetLookAt: THREE.Vector3): void {
        const startPos = this.camera.position.clone()
        const startLookAt = this.cameraTarget.clone()
        const duration = 1000
        const startTime = Date.now()
        
        const animate = () => {
            const elapsed = Date.now() - startTime
            const progress = Math.min(elapsed / duration, 1)
            const eased = this.easeInOutCubic(progress)
            
            this.camera.position.lerpVectors(startPos, targetPos, eased)
            this.cameraTarget.lerpVectors(startLookAt, targetLookAt, eased)
            this.camera.lookAt(this.cameraTarget)
            
            if (progress < 1) {
                requestAnimationFrame(animate)
            }
        }
        
        animate()
    }
    
    easeInOutCubic(t: number): number {
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    }
    
    rotateScene(speed: number): void {
        this.currentRotation += speed
        this.bidGroup.rotation.y = this.currentRotation
        this.askGroup.rotation.y = this.currentRotation
        this.historicalGroup.rotation.y = this.currentRotation
    }
    
    resetCamera() {
        this.setView('default')
        this.bidGroup.rotation.y = 0
        this.askGroup.rotation.y = 0
        this.historicalGroup.rotation.y = 0
        this.currentRotation = 0
        this.targetRotation = 0
    }
    
    toggleParticles(enabled: boolean): void {
        this.particleSystem.visible = enabled
    }
    
    createHeatmapOverlay(): void {
        this.heatmapGroup = new THREE.Group()
        // raise above ground to avoid z-fighting and make more visible
        this.heatmapGroup.position.y = 0.5
        // force draw order above other geometry
        this.heatmapGroup.renderOrder = 999
        this.scene.add(this.heatmapGroup)
    }

    // heatmap parameters
    private heatmapIntensity = 8
    private heatmapDecay = 0.98

    setHeatmapIntensity(v: number): void {
        this.heatmapIntensity = Math.max(1, Math.min(100, Math.floor(v)))
    }

    setHeatmapDecay(v: number): void {
        // v is passed as per-thousand integer, convert to multiplier
        const m = Math.max(90, Math.min(999, Math.floor(v)))
        this.heatmapDecay = m / 1000
    }
    
    updateHeatmap(bids: OrderBookLevel[], asks: OrderBookLevel[]): void {
        const allLevels = [...bids.slice(0, 10), ...asks.slice(0, 10)]
        
        allLevels.forEach((level: OrderBookLevel) => {
            const priceKey = Math.round(level.price * 100)
            const current = this.heatmapData.get(priceKey) || 0
            this.heatmapData.set(priceKey, current + level.quantity)
        })
        
        // decay old heatmap data
        for (const [key, value] of this.heatmapData.entries()) {
            this.heatmapData.set(key, value * this.heatmapDecay)
            if (value < 0.01) this.heatmapData.delete(key)
        }
        
        // clear heatmap visuals
        while (this.heatmapGroup.children.length > 0) {
            this.heatmapGroup.remove(this.heatmapGroup.children[0])
        }
        
    // find max for normalization
    const maxActivity = Math.max(...Array.from(this.heatmapData.values()), 1)
        
        // render heatmap squares
        let bidIndex = 0
        let askIndex = 0
        
        bids.slice(0, 10).forEach((bid: OrderBookLevel) => {
            const priceKey = Math.round(bid.price * 100)
            const activity = this.heatmapData.get(priceKey) || 0
            // amplify small activity values for better visibility
            const intensity = Math.min(1, (activity / maxActivity) * this.heatmapIntensity)
            
            const geometry = new THREE.PlaneGeometry(0.7, 0.7)
            const material = new THREE.MeshBasicMaterial({
                color: new THREE.Color(0, Math.min(1, intensity), 0),
                transparent: true,
                opacity: Math.min(0.95, intensity * 0.9),
                side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending,
                depthTest: false,
                depthWrite: false
            })
            const plane = new THREE.Mesh(geometry, material)
            plane.position.set(-bidIndex * 0.6 - 2, 0, 0)
            plane.rotation.x = -Math.PI / 2
            plane.renderOrder = 1000
            this.heatmapGroup.add(plane)
            bidIndex++
        })
        
        asks.slice(0, 10).forEach((ask: OrderBookLevel) => {
            const priceKey = Math.round(ask.price * 100)
            const activity = this.heatmapData.get(priceKey) || 0
            const intensity = Math.min(1, (activity / maxActivity) * this.heatmapIntensity)
            
            const geometry = new THREE.PlaneGeometry(0.7, 0.7)
            const material = new THREE.MeshBasicMaterial({
                color: new THREE.Color(Math.min(1, intensity), 0, 0),
                transparent: true,
                opacity: Math.min(0.95, intensity * 0.9),
                side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending,
                depthTest: false,
                depthWrite: false
            })
            const plane = new THREE.Mesh(geometry, material)
            plane.position.set(askIndex * 0.6 + 2, 0, 0)
            plane.rotation.x = -Math.PI / 2
            plane.renderOrder = 1000
            this.heatmapGroup.add(plane)
            askIndex++
        })
    }
    
    createVolumeProfile(): void {
        this.volumeProfileGroup = new THREE.Group()
        this.volumeProfileGroup.position.set(25, 0, 0)
        this.scene.add(this.volumeProfileGroup)
    }
    
    updateVolumeProfile(bids: OrderBookLevel[], asks: OrderBookLevel[]): void {
        // clear previous volume profile
        while (this.volumeProfileGroup.children.length > 0) {
            this.volumeProfileGroup.remove(this.volumeProfileGroup.children[0])
        }
        
        const allLevels = [...bids, ...asks]
        if (allLevels.length === 0) return
        
        const minPrice = Math.min(...allLevels.map(l => l.price))
        const maxPrice = Math.max(...allLevels.map(l => l.price))
        const priceRange = maxPrice - minPrice
        const bucketCount = 20
        const bucketSize = priceRange / bucketCount
        
        // aggregate volume into price buckets
        const buckets: number[] = new Array(bucketCount).fill(0)
        allLevels.forEach((level: OrderBookLevel) => {
            const bucketIndex = Math.floor((level.price - minPrice) / bucketSize)
            const idx = Math.min(bucketIndex, bucketCount - 1)
            buckets[idx] += level.quantity
        })
        
        const maxVolume = Math.max(...buckets, 1)
        
        // render volume profile bars
        buckets.forEach((volume: number, i: number) => {
            const height = (volume / maxVolume) * 15
            const geometry = new THREE.BoxGeometry(0.3, height, 0.3)
            const material = new THREE.MeshBasicMaterial({
                color: 0x888888,
                transparent: true,
                opacity: 0.6
            })
            const bar = new THREE.Mesh(geometry, material)
            bar.position.set(0, height / 2, -i * 0.35 + (bucketCount * 0.35) / 2)
            this.volumeProfileGroup.add(bar)
        })
    }
    
    initAudio(): void {
        try {
            this.audioContext = new AudioContext()
            this.audioEnabled = true
        } catch (e) {
            // route to logger to avoid console noise
            try { logger.warn('audio not supported') } catch (err) {}
            this.audioEnabled = false
        }
    }
    
    playTradeSound(side: string, size: number): void {
        if (!this.audioEnabled || !this.audioContext) return
        
        const oscillator = this.audioContext.createOscillator()
        const gainNode = this.audioContext.createGain()
        
        oscillator.connect(gainNode)
        gainNode.connect(this.audioContext.destination)
        
        // different pitch for buys vs sells
        oscillator.frequency.value = side === 'buy' ? 440 : 330
        
        // volume based on trade size (normalized)
        const volume = Math.min(size / 100, 0.3)
        gainNode.gain.setValueAtTime(volume, this.audioContext.currentTime)
        gainNode.gain.exponentialRampToValueAtTime(0.01, this.audioContext.currentTime + 0.2)
        
        oscillator.type = 'sine'
        oscillator.start(this.audioContext.currentTime)
        oscillator.stop(this.audioContext.currentTime + 0.2)
        // log sound event
        try {
            logger.sound(`trade sound ${side} size:${size.toFixed(2)}`, { side, size })
        } catch (e) {
            // ignore if logger not available
        }
    }
    
    playLiquidityWallSound(): void {
        if (!this.audioEnabled || !this.audioContext) return
        
        const oscillator = this.audioContext.createOscillator()
        const gainNode = this.audioContext.createGain()
        
        oscillator.connect(gainNode)
        gainNode.connect(this.audioContext.destination)
        
        oscillator.frequency.value = 220
        gainNode.gain.setValueAtTime(0.15, this.audioContext.currentTime)
        gainNode.gain.exponentialRampToValueAtTime(0.01, this.audioContext.currentTime + 0.5)
        
        oscillator.type = 'square'
        oscillator.start(this.audioContext.currentTime)
        oscillator.stop(this.audioContext.currentTime + 0.5)
        try {
            logger.sound('liquidity wall sound', {})
        } catch (e) {
            // ignore
        }
    }
    
    toggleAudio(enabled: boolean): void {
        this.audioEnabled = enabled
        if (enabled && !this.audioContext) {
            this.initAudio()
        }
    }
    
    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight
        this.camera.updateProjectionMatrix()
        this.renderer.setSize(window.innerWidth, window.innerHeight)
    }
    
    render() {
        this.updateCameraMovement()
        this.updateParticles()
        
        if (Math.random() < 0.05) {
            this.spawnTradeParticle(Math.random() > 0.5 ? 'buy' : 'sell')
        }
        
        this.renderer.render(this.scene, this.camera)
    }
}
