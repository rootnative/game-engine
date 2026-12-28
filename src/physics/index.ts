import { addComponent, defineComponent, removeComponent } from '../core'
import type { Component, EntityId, System, World } from '../core'

export type Position2D = Component<{ x: 'f32'; y: 'f32' }>
export type Velocity2D = Component<{ x: 'f32'; y: 'f32' }>

export type BodyComponent = Component<{
  type: 'u8'
  shape: 'u8'
  flags: 'u8'
  halfW: 'f32'
  halfH: 'f32'
  invMass: 'f32'
  rest: 'f32'
  fric: 'f32'
  layer: 'u32'
  collides: 'u32'
}>

export type BodyShape =
  | { readonly kind: 'circle'; readonly radius: number }
  | { readonly kind: 'box'; readonly width: number; readonly height: number }

export interface BodyDef {
  readonly type: 'static' | 'dynamic'
  readonly position: { readonly x: number; readonly y: number }
  readonly velocity?: { readonly x: number; readonly y: number }
  readonly shape: BodyShape
  readonly mass?: number
  readonly friction?: number
  readonly restitution?: number
  readonly sensor?: boolean
  readonly layer?: number
  readonly collidesWith?: number
}

export interface PhysicsOptions {
  readonly world: World
  readonly position: Position2D
  readonly velocity: Velocity2D
  readonly gravity?: { readonly x: number; readonly y: number }
  readonly maxContacts?: number
}

export interface Contacts {
  readonly count: number
  readonly dropped: number
  readonly a: Uint32Array
  readonly b: Uint32Array
  readonly nx: Float32Array
  readonly ny: Float32Array
  readonly depth: Float32Array
  readonly impulse: Float32Array
  readonly sensor: Uint8Array
  readonly began: Uint8Array
}

export interface EndedContacts {
  readonly count: number
  readonly a: Uint32Array
  readonly b: Uint32Array
}

type MutableContacts = { -readonly [K in keyof Contacts]: Contacts[K] }
type MutableEndedContacts = {
  -readonly [K in keyof EndedContacts]: EndedContacts[K]
}

export interface Physics {
  readonly body: BodyComponent
  readonly attach: (id: EntityId, def: BodyDef) => void
  readonly detach: (id: EntityId) => void
  readonly step: System
  readonly contacts: Contacts
  readonly ended: EndedContacts
  readonly touching: Uint8Array
  readonly destroy: () => void
}

export const TOUCH_BOTTOM = 1
export const TOUCH_TOP = 2
export const TOUCH_LEFT = 4
export const TOUCH_RIGHT = 8

const SHAPE_CIRCLE = 0
const SHAPE_BOX = 1
const TYPE_STATIC = 0
const TYPE_DYNAMIC = 1
const FLAG_SENSOR = 1
const DEFAULT_LAYER = 1
const ALL_LAYERS = 0xffffffff

export function createPhysics(opts: PhysicsOptions): Physics {
  const ecsWorld = opts.world
  const Position = opts.position
  const Velocity = opts.velocity
  const Body = defineComponent(ecsWorld, {
    type: 'u8',
    shape: 'u8',
    flags: 'u8',
    halfW: 'f32',
    halfH: 'f32',
    invMass: 'f32',
    rest: 'f32',
    fric: 'f32',
    layer: 'u32',
    collides: 'u32',
  })

  const posX = Position.data.x as Float32Array
  const posY = Position.data.y as Float32Array
  const velX = Velocity.data.x as Float32Array
  const velY = Velocity.data.y as Float32Array
  const bodyType = Body.data.type as Uint8Array
  const bodyShape = Body.data.shape as Uint8Array
  const bodyFlags = Body.data.flags as Uint8Array
  const halfW = Body.data.halfW as Float32Array
  const halfH = Body.data.halfH as Float32Array
  const invMass = Body.data.invMass as Float32Array
  const rest = Body.data.rest as Float32Array
  const fric = Body.data.fric as Float32Array
  const layer = Body.data.layer as Uint32Array
  const collides = Body.data.collides as Uint32Array

  const gravityX = opts.gravity?.x ?? 0
  const gravityY = opts.gravity?.y ?? 600

  const maxContacts = opts.maxContacts ?? 2 * ecsWorld.capacity
  if (!Number.isInteger(maxContacts) || maxContacts <= 0) {
    throw new Error('maxContacts must be a positive integer')
  }
  const contacts: MutableContacts = {
    count: 0,
    dropped: 0,
    a: new Uint32Array(maxContacts),
    b: new Uint32Array(maxContacts),
    nx: new Float32Array(maxContacts),
    ny: new Float32Array(maxContacts),
    depth: new Float32Array(maxContacts),
    impulse: new Float32Array(maxContacts),
    sensor: new Uint8Array(maxContacts),
    began: new Uint8Array(maxContacts),
  }
  const ended: MutableEndedContacts = {
    count: 0,
    a: new Uint32Array(maxContacts),
    b: new Uint32Array(maxContacts),
  }

  const touching = new Uint8Array(ecsWorld.capacity)

  // The pairs of the last step, and a hash table from a pair to its index.
  // The table has open addressing, and at least 2 slots for each pair, so a
  // search always finds an empty slot.
  let tableSize = 2
  while (tableSize < 2 * maxContacts) tableSize *= 2
  const tableMask = tableSize - 1
  const pairTable = new Int32Array(tableSize).fill(-1)
  const lastA = new Uint32Array(maxContacts)
  const lastB = new Uint32Array(maxContacts)
  const lastSlot = new Int32Array(maxContacts)
  const lastSeen = new Uint8Array(maxContacts)
  let lastCount = 0

  // An id that got a new body since the last step. Its old pairs end, and
  // its contacts begin again, because the id can belong to a new entity.
  const attached = new Uint8Array(ecsWorld.capacity)
  let anyAttached = false

  function pairSlot(a: number, b: number): number {
    return (Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) & tableMask
  }

  function findLastPair(a: number, b: number): number {
    let slot = pairSlot(a, b)
    for (;;) {
      const index = pairTable[slot]
      if (index < 0) return -1
      if (lastA[index] === a && lastB[index] === b) return index
      slot = (slot + 1) & tableMask
    }
  }

  function forgetLastPairs(): void {
    for (let i = 0; i < lastCount; i++) {
      pairTable[lastSlot[i]] = -1
      lastSeen[i] = 0
    }
    lastCount = 0
  }

  function trackPairs(): void {
    let endedCount = 0
    for (let i = 0; i < lastCount; i++) {
      if (lastSeen[i] === 0) {
        ended.a[endedCount] = lastA[i]
        ended.b[endedCount] = lastB[i]
        endedCount++
      }
      pairTable[lastSlot[i]] = -1
      lastSeen[i] = 0
    }
    ended.count = endedCount

    const count = contacts.count
    for (let i = 0; i < count; i++) {
      const a = contacts.a[i]
      const b = contacts.b[i]
      let slot = pairSlot(a, b)
      while (pairTable[slot] >= 0) slot = (slot + 1) & tableMask
      pairTable[slot] = i
      lastSlot[i] = slot
      lastA[i] = a
      lastB[i] = b
    }
    lastCount = count

    if (anyAttached) {
      attached.fill(0)
      anyAttached = false
    }
  }

  const dynamicIds: number[] = []
  const staticIds: number[] = []

  function attach(id: EntityId, def: BodyDef): void {
    addComponent(ecsWorld, id, Position, {
      x: def.position.x,
      y: def.position.y,
    })
    addComponent(ecsWorld, id, Velocity, {
      x: def.velocity?.x ?? 0,
      y: def.velocity?.y ?? 0,
    })

    const isDynamic = def.type === 'dynamic'
    let hw: number
    let hh: number
    let shape: number
    if (def.shape.kind === 'circle') {
      shape = SHAPE_CIRCLE
      hw = def.shape.radius
      hh = def.shape.radius
    } else {
      shape = SHAPE_BOX
      hw = def.shape.width / 2
      hh = def.shape.height / 2
    }

    let inv = 0
    if (isDynamic) {
      const m =
        def.mass !== undefined
          ? def.mass
          : def.shape.kind === 'circle'
            ? Math.PI * def.shape.radius * def.shape.radius
            : def.shape.width * def.shape.height
      inv = m > 0 ? 1 / m : 0
    }

    attached[id] = 1
    anyAttached = true

    addComponent(ecsWorld, id, Body, {
      type: isDynamic ? TYPE_DYNAMIC : TYPE_STATIC,
      shape,
      flags: def.sensor === true ? FLAG_SENSOR : 0,
      halfW: hw,
      halfH: hh,
      invMass: inv,
      rest: def.restitution ?? 0,
      fric: def.friction ?? 0,
      layer: def.layer ?? DEFAULT_LAYER,
      collides: def.collidesWith ?? ALL_LAYERS,
    })
  }

  function detach(id: EntityId): void {
    removeComponent(ecsWorld, id, Body)
  }

  function resolveContact(
    a: number,
    b: number,
    nx: number,
    ny: number,
    overlap: number,
  ): void {
    // A record always has the lower id as `a`, so one pair has one form.
    if (a > b) {
      const lower = b
      b = a
      a = lower
      nx = -nx
      ny = -ny
    }

    const sensor = (bodyFlags[a] | bodyFlags[b]) & FLAG_SENSOR

    let record = -1
    if (contacts.count < maxContacts) {
      record = contacts.count++
      contacts.a[record] = a
      contacts.b[record] = b
      contacts.nx[record] = nx
      contacts.ny[record] = ny
      contacts.depth[record] = overlap
      contacts.impulse[record] = 0
      contacts.sensor[record] = sensor
      let began = 1
      if (attached[a] === 0 && attached[b] === 0) {
        const last = findLastPair(a, b)
        if (last >= 0) {
          lastSeen[last] = 1
          began = 0
        }
      }
      contacts.began[record] = began
    } else {
      contacts.dropped++
    }
    if (sensor !== 0) return

    const absX = nx < 0 ? -nx : nx
    const absY = ny < 0 ? -ny : ny
    if (absX > absY) {
      touching[a] |= nx > 0 ? TOUCH_RIGHT : TOUCH_LEFT
      touching[b] |= nx > 0 ? TOUCH_LEFT : TOUCH_RIGHT
    } else {
      touching[a] |= ny > 0 ? TOUCH_BOTTOM : TOUCH_TOP
      touching[b] |= ny > 0 ? TOUCH_TOP : TOUCH_BOTTOM
    }

    const ima = invMass[a]
    const imb = invMass[b]
    const totalIM = ima + imb
    if (totalIM === 0) return

    const sepA = (overlap * ima) / totalIM
    const sepB = (overlap * imb) / totalIM
    posX[a] -= nx * sepA
    posY[a] -= ny * sepA
    posX[b] += nx * sepB
    posY[b] += ny * sepB

    const rvx = velX[b] - velX[a]
    const rvy = velY[b] - velY[a]
    const velN = rvx * nx + rvy * ny
    if (velN > 0) return

    const e = rest[a] < rest[b] ? rest[a] : rest[b]
    const j = (-(1 + e) * velN) / totalIM
    if (record >= 0) contacts.impulse[record] = j
    velX[a] -= j * nx * ima
    velY[a] -= j * ny * ima
    velX[b] += j * nx * imb
    velY[b] += j * ny * imb

    const tx = -ny
    const ty = nx
    const velT = rvx * tx + rvy * ty
    const mu = (fric[a] + fric[b]) * 0.5
    if (mu === 0) return
    let jt = -velT / totalIM
    const maxJt = j * mu
    if (jt > maxJt) jt = maxJt
    else if (jt < -maxJt) jt = -maxJt
    velX[a] -= jt * tx * ima
    velY[a] -= jt * ty * ima
    velX[b] += jt * tx * imb
    velY[b] += jt * ty * imb
  }

  function collideCircleCircle(a: number, b: number): void {
    const dx = posX[b] - posX[a]
    const dy = posY[b] - posY[a]
    const r = halfW[a] + halfW[b]
    const distSq = dx * dx + dy * dy
    if (distSq >= r * r) return
    if (distSq === 0) {
      // Two centres at one point give no direction, so use a fixed one.
      resolveContact(a, b, 1, 0, r)
      return
    }
    const dist = Math.sqrt(distSq)
    resolveContact(a, b, dx / dist, dy / dist, r - dist)
  }

  function collideCircleBox(c: number, box: number): void {
    const cx = posX[c]
    const cy = posY[c]
    const bx = posX[box]
    const by = posY[box]
    const hw = halfW[box]
    const hh = halfH[box]
    const r = halfW[c]

    let qx = cx
    if (qx < bx - hw) qx = bx - hw
    else if (qx > bx + hw) qx = bx + hw
    let qy = cy
    if (qy < by - hh) qy = by - hh
    else if (qy > by + hh) qy = by + hh

    const dx = cx - qx
    const dy = cy - qy
    const distSq = dx * dx + dy * dy
    if (distSq >= r * r) return

    let nx: number
    let ny: number
    let overlap: number
    if (distSq === 0) {
      const dxb = cx - bx
      const dyb = cy - by
      const px = hw - Math.abs(dxb)
      const py = hh - Math.abs(dyb)
      if (px < py) {
        nx = dxb < 0 ? -1 : 1
        ny = 0
        overlap = px + r
      } else {
        nx = 0
        ny = dyb < 0 ? -1 : 1
        overlap = py + r
      }
    } else {
      const dist = Math.sqrt(distSq)
      nx = dx / dist
      ny = dy / dist
      overlap = r - dist
    }
    resolveContact(box, c, nx, ny, overlap)
  }

  function collideBoxBox(a: number, b: number): void {
    const dx = posX[b] - posX[a]
    const px = halfW[a] + halfW[b] - Math.abs(dx)
    if (px <= 0) return
    const dy = posY[b] - posY[a]
    const py = halfH[a] + halfH[b] - Math.abs(dy)
    if (py <= 0) return
    let nx: number
    let ny: number
    let overlap: number
    if (px < py) {
      nx = dx < 0 ? -1 : 1
      ny = 0
      overlap = px
    } else {
      nx = 0
      ny = dy < 0 ? -1 : 1
      overlap = py
    }
    resolveContact(a, b, nx, ny, overlap)
  }

  function collide(a: number, b: number): void {
    const sa = bodyShape[a]
    const sb = bodyShape[b]
    if (sa === SHAPE_CIRCLE && sb === SHAPE_CIRCLE) collideCircleCircle(a, b)
    else if (sa === SHAPE_CIRCLE && sb === SHAPE_BOX) collideCircleBox(a, b)
    else if (sa === SHAPE_BOX && sb === SHAPE_CIRCLE) collideCircleBox(b, a)
    else collideBoxBox(a, b)
  }

  let warnedNotFinite = false

  /**
   * False when a number of the body is NaN or infinite. Such a body must meet no
   * other body, because one contact gives the bad number to both, and a pile of
   * bodies passes it on to each body in the same step.
   */
  function hasFiniteState(id: number): boolean {
    const sum =
      posX[id] +
      posY[id] +
      velX[id] +
      velY[id] +
      halfW[id] +
      halfH[id] +
      invMass[id] +
      rest[id] +
      fric[id]
    if (Number.isFinite(sum)) return true

    if (!warnedNotFinite && typeof __DEV__ !== 'undefined' && __DEV__) {
      warnedNotFinite = true
      console.warn(
        `The body of entity ${id} has a number that is NaN or infinite: position (${posX[id]}, ${posY[id]}), velocity (${velX[id]}, ${velY[id]}). It collides with nothing until each of its numbers is finite.`,
      )
    }
    return false
  }

  const requiredMask = Body.bit | Position.bit | Velocity.bit
  const bodyOnlyMask = Body.bit | Position.bit

  const step: System = (_w, ctx) => {
    const dt = ctx.time.delta

    contacts.count = 0
    contacts.dropped = 0
    dynamicIds.length = 0
    staticIds.length = 0
    const n = ecsWorld.nextId
    const alive = ecsWorld.alive
    const mask = ecsWorld.mask
    touching.fill(0, 0, n)
    let usedLayers = 0
    let acceptedByAll = ALL_LAYERS
    let hasNoLayer = false
    for (let i = 0; i < n; i++) {
      if (alive[i] === 0) continue
      const m = mask[i]
      if (bodyType[i] === TYPE_DYNAMIC) {
        if ((m & requiredMask) !== requiredMask) continue
        dynamicIds.push(i)
      } else if ((m & bodyOnlyMask) === bodyOnlyMask) {
        if (!hasFiniteState(i)) continue
        staticIds.push(i)
      } else {
        continue
      }
      usedLayers |= layer[i]
      acceptedByAll &= collides[i]
      if (layer[i] === 0) hasNoLayer = true
    }
    // When each body accepts each layer in use, no pair can fail the filter.
    // The pair loops then skip the check, which costs about 15 % of a step.
    const filtered = hasNoLayer || (usedLayers & ~acceptedByAll) !== 0

    // Moves each dynamic body, and keeps the ones that can collide at the start
    // of the list.
    let dynN = 0
    for (let i = 0; i < dynamicIds.length; i++) {
      const id = dynamicIds[i]
      velX[id] += gravityX * dt
      velY[id] += gravityY * dt
      posX[id] += velX[id] * dt
      posY[id] += velY[id] * dt
      if (hasFiniteState(id)) dynamicIds[dynN++] = id
    }

    for (let i = 0; i < dynN; i++) {
      const a = dynamicIds[i]
      const layerA = layer[a]
      const collidesA = collides[a]
      for (let j = i + 1; j < dynN; j++) {
        const b = dynamicIds[j]
        if (
          !filtered ||
          ((layerA & collides[b]) !== 0 && (layer[b] & collidesA) !== 0)
        ) {
          collide(a, b)
        }
      }
    }

    // The static pairs run last. A dynamic pair can push a body into a static
    // body, and this order moves the body out again in the same step.
    const stN = staticIds.length
    for (let i = 0; i < dynN; i++) {
      const a = dynamicIds[i]
      const layerA = layer[a]
      const collidesA = collides[a]
      for (let j = 0; j < stN; j++) {
        const b = staticIds[j]
        if (
          !filtered ||
          ((layerA & collides[b]) !== 0 && (layer[b] & collidesA) !== 0)
        ) {
          collide(a, b)
        }
      }
    }

    trackPairs()
  }

  return {
    body: Body,
    attach,
    detach,
    step,
    contacts,
    ended,
    touching,
    destroy() {
      touching.fill(0)
      contacts.count = 0
      contacts.dropped = 0
      ended.count = 0
      forgetLastPairs()
      dynamicIds.length = 0
      staticIds.length = 0
    },
  }
}
