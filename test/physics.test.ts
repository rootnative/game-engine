import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  addComponent,
  createEntity,
  createWorld,
  defineComponent,
  destroyEntity,
} from '../src/core'
import type { FrameContext } from '../src/core'
import {
  createPhysics,
  TOUCH_BOTTOM,
  TOUCH_LEFT,
  TOUCH_RIGHT,
  TOUCH_TOP,
} from '../src/physics'
import type { BodyDef, PhysicsOptions } from '../src/physics'

const DT = 1 / 60

function frame(delta: number): FrameContext {
  return {
    time: { current: 0, previous: 0, delta },
    input: { touches: [], pointers: [] },
    screen: { width: 0, height: 0 },
    events: [],
    dispatch: () => {},
  }
}

function setup(
  gravity?: PhysicsOptions['gravity'],
  maxContacts?: PhysicsOptions['maxContacts'],
) {
  const world = createWorld({ capacity: 16 })
  const Position = defineComponent(world, { x: 'f32', y: 'f32' })
  const Velocity = defineComponent(world, { x: 'f32', y: 'f32' })
  const physics = createPhysics({
    world,
    position: Position,
    velocity: Velocity,
    gravity,
    maxContacts,
  })
  const body = (def: BodyDef) => {
    const id = createEntity(world)
    physics.attach(id, def)
    return id
  }
  const pos = (id: number) => [Position.data.x[id], Position.data.y[id]]
  const vel = (id: number) => [Velocity.data.x[id], Velocity.data.y[id]]
  const step = () => physics.step(world, frame(DT))
  return { world, Position, Velocity, physics, body, pos, vel, step }
}

const NO_GRAVITY = { x: 0, y: 0 }

interface Surface {
  readonly restitution?: number
  readonly friction?: number
  readonly sensor?: boolean
  readonly layer?: number
  readonly collidesWith?: number
}

/**
 * A ball of radius 10 at the origin that moves down at 600 px/s, and a static
 * floor 200 wide and 20 high whose top edge is at y = 15. After one step at
 * 60 Hz, the ball has moved 10 px down and overlaps the floor by 5 px.
 */
function ballOnFloor(
  ball: Surface & { readonly vx?: number } = {},
  floor: Surface = {},
) {
  const { vx = 0, ...ballSurface } = ball
  const s = setup(NO_GRAVITY)
  s.body({
    type: 'static',
    position: { x: 0, y: 25 },
    shape: { kind: 'box', width: 200, height: 20 },
    ...floor,
  })
  const ballId = s.body({
    type: 'dynamic',
    position: { x: 0, y: 0 },
    velocity: { x: vx, y: 600 },
    shape: { kind: 'circle', radius: 10 },
    ...ballSurface,
  })
  return { ...s, ballId }
}

describe('integration', () => {
  it('adds gravity to the velocity, then moves the body by the new velocity', () => {
    const { body, pos, vel, step } = setup({ x: 0, y: 600 })
    const id = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'circle', radius: 1 },
    })
    step()
    expect(vel(id)[1]).toBeCloseTo(10)
    expect(pos(id)[1]).toBeCloseTo(10 / 60)
  })

  it('uses 600 px/s² down when gravity is not given', () => {
    const { body, vel, step } = setup()
    const id = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'circle', radius: 1 },
    })
    step()
    expect(vel(id)).toEqual([0, expect.closeTo(10)])
  })

  it('keeps a body still with zero gravity and no velocity', () => {
    const { body, pos, step } = setup(NO_GRAVITY)
    const id = body({
      type: 'dynamic',
      position: { x: 3, y: 4 },
      shape: { kind: 'circle', radius: 1 },
    })
    step()
    expect(pos(id)).toEqual([3, 4])
  })

  it('never moves a static body', () => {
    const { body, pos, step } = setup()
    const id = body({
      type: 'static',
      position: { x: 3, y: 4 },
      velocity: { x: 100, y: 100 },
      shape: { kind: 'box', width: 10, height: 10 },
    })
    step()
    expect(pos(id)).toEqual([3, 4])
  })
})

describe('mass', () => {
  it('takes the area as the mass when none is given', () => {
    const { body, physics } = setup()
    const circle = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'circle', radius: 2 },
    })
    const box = body({
      type: 'dynamic',
      position: { x: 50, y: 0 },
      shape: { kind: 'box', width: 4, height: 5 },
    })
    const invMass = physics.body.data.invMass
    expect(invMass[circle]).toBeCloseTo(1 / (Math.PI * 4))
    expect(invMass[box]).toBeCloseTo(1 / 20)
  })

  it('gives a static body and a zero mass no inverse mass', () => {
    const { body, physics } = setup()
    const wall = body({
      type: 'static',
      position: { x: 0, y: 0 },
      shape: { kind: 'box', width: 4, height: 5 },
    })
    const anchor = body({
      type: 'dynamic',
      position: { x: 50, y: 0 },
      shape: { kind: 'circle', radius: 1 },
      mass: 0,
    })
    expect(physics.body.data.invMass[wall]).toBe(0)
    expect(physics.body.data.invMass[anchor]).toBe(0)
  })

  it('moves each body out of an overlap by its share of the inverse mass', () => {
    const { body, pos, step } = setup(NO_GRAVITY)
    const heavy = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'circle', radius: 10 },
      mass: 3,
    })
    const light = body({
      type: 'dynamic',
      position: { x: 15, y: 0 },
      shape: { kind: 'circle', radius: 10 },
      mass: 1,
    })
    step()
    expect(pos(heavy)[0]).toBeCloseTo(-1.25)
    expect(pos(light)[0]).toBeCloseTo(18.75)
  })
})

describe('contacts', () => {
  it('rests a ball on a static floor when the restitution is 0', () => {
    const { ballId, pos, vel, step } = ballOnFloor()
    step()
    expect(pos(ballId)[1]).toBeCloseTo(5)
    expect(vel(ballId)[1]).toBeCloseTo(0)
  })

  it('bounces a ball when both bodies have a restitution of 1', () => {
    const { ballId, vel, step } = ballOnFloor(
      { restitution: 1 },
      { restitution: 1 },
    )
    step()
    expect(vel(ballId)[1]).toBeCloseTo(-600)
  })

  it('uses the smaller restitution of the two bodies', () => {
    const { ballId, vel, step } = ballOnFloor({ restitution: 1 })
    step()
    expect(vel(ballId)[1]).toBeCloseTo(0)
  })

  it('keeps the sliding speed with no friction', () => {
    const { ballId, vel, step } = ballOnFloor({ vx: 300 })
    step()
    expect(vel(ballId)[0]).toBeCloseTo(300)
  })

  it('stops the sliding when the friction is high enough', () => {
    const { ballId, vel, step } = ballOnFloor(
      { vx: 300, friction: 1 },
      { friction: 1 },
    )
    step()
    expect(vel(ballId)[0]).toBeCloseTo(0)
  })

  it('limits the friction impulse to the friction times the normal impulse', () => {
    const { ballId, vel, step } = ballOnFloor(
      { vx: 300, friction: 0.25 },
      { friction: 0.25 },
    )
    step()
    expect(vel(ballId)[0]).toBeCloseTo(150)
  })

  it('swaps the velocities of two equal balls in an elastic head-on hit', () => {
    const { body, vel, step } = setup(NO_GRAVITY)
    const a = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      velocity: { x: 100, y: 0 },
      shape: { kind: 'circle', radius: 10 },
      restitution: 1,
    })
    const b = body({
      type: 'dynamic',
      position: { x: 19, y: 0 },
      velocity: { x: -100, y: 0 },
      shape: { kind: 'circle', radius: 10 },
      restitution: 1,
    })
    step()
    expect(vel(a)[0]).toBeCloseTo(-100)
    expect(vel(b)[0]).toBeCloseTo(100)
  })

  it('moves two balls at the same point apart on the x axis', () => {
    const { body, physics, pos, step } = setup(NO_GRAVITY)
    const ball = {
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'circle', radius: 10 },
    } as const
    const a = body(ball)
    const b = body(ball)
    step()
    expect(pos(a)).toEqual([-10, 0])
    expect(pos(b)).toEqual([10, 0])
    expect(physics.contacts.count).toBe(1)
    expect(physics.contacts.depth[0]).toBe(20)
    step()
    expect(physics.contacts.count).toBe(0)
  })

  it('moves a box out of a static box along the axis of the smaller overlap', () => {
    const { body, pos, step } = setup(NO_GRAVITY)
    const box = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'box', width: 20, height: 20 },
    })
    body({
      type: 'static',
      position: { x: 0, y: 18 },
      shape: { kind: 'box', width: 100, height: 20 },
    })
    step()
    expect(pos(box)[0]).toBeCloseTo(0)
    expect(pos(box)[1]).toBeCloseTo(-2)
  })

  it('pushes out a ball whose centre is inside a box', () => {
    const { body, pos, step } = setup(NO_GRAVITY)
    body({
      type: 'static',
      position: { x: 0, y: 0 },
      shape: { kind: 'box', width: 40, height: 20 },
    })
    const ball = body({
      type: 'dynamic',
      position: { x: 0, y: 8 },
      shape: { kind: 'circle', radius: 5 },
    })
    step()
    expect(pos(ball)[0]).toBeCloseTo(0)
    expect(pos(ball)[1]).toBeCloseTo(15)
  })

  it('keeps a body out of a wall when a second body pushes it there', () => {
    const { body, pos, step } = setup(NO_GRAVITY)
    body({
      type: 'static',
      position: { x: -10, y: 0 },
      shape: { kind: 'box', width: 20, height: 200 },
    })
    const ball = {
      type: 'dynamic',
      shape: { kind: 'circle', radius: 10 },
    } as const
    const atWall = body({ ...ball, position: { x: 10, y: 0 } })
    const pusher = body({ ...ball, position: { x: 25, y: 0 } })
    step()
    expect(pos(atWall)[0]).toBeCloseTo(10)
    expect(pos(pusher)[0]).toBeCloseTo(27.5)
  })

  it('never resolves two static bodies', () => {
    const { body, pos, step } = setup(NO_GRAVITY)
    const a = body({
      type: 'static',
      position: { x: 0, y: 0 },
      shape: { kind: 'box', width: 20, height: 20 },
    })
    const b = body({
      type: 'static',
      position: { x: 5, y: 0 },
      shape: { kind: 'box', width: 20, height: 20 },
    })
    step()
    expect(pos(a)).toEqual([0, 0])
    expect(pos(b)).toEqual([5, 0])
  })
})

describe('contact records', () => {
  const circle = { kind: 'circle', radius: 10 } as const
  const box = { kind: 'box', width: 20, height: 20 } as const

  /** Two dynamic bodies, 20 wide, whose centres are 15 apart on the x axis. */
  function overlappingPair(
    first: BodyDef['shape'],
    second: BodyDef['shape'],
    maxContacts?: number,
  ) {
    const s = setup(NO_GRAVITY, maxContacts)
    const a = s.body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: first,
    })
    const b = s.body({
      type: 'dynamic',
      position: { x: 15, y: 0 },
      shape: second,
    })
    return { ...s, a, b }
  }

  it('records the two ids, the normal, the overlap and the impulse', () => {
    const { ballId, physics, step } = ballOnFloor()
    step()
    const c = physics.contacts
    expect(c.count).toBe(1)
    expect(c.dropped).toBe(0)
    expect(c.a[0]).toBe(0)
    expect(c.b[0]).toBe(ballId)
    expect([c.nx[0], c.ny[0]]).toEqual([0, -1])
    expect(c.depth[0]).toBeCloseTo(5)
    const ballMass = Math.PI * 10 * 10
    expect(c.impulse[0] / (600 * ballMass)).toBeCloseTo(1, 5)
  })

  it.each([
    ['circle', 'circle', circle, circle],
    ['circle', 'box', circle, box],
    ['box', 'circle', box, circle],
    ['box', 'box', box, box],
  ])(
    'points the normal from the lower id to the higher id: %s, then %s',
    (_first, _second, first, second) => {
      const { a, b, physics, step } = overlappingPair(first, second)
      step()
      const c = physics.contacts
      expect(c.count).toBe(1)
      expect(c.a[0]).toBe(a)
      expect(c.b[0]).toBe(b)
      expect(c.nx[0]).toBe(1)
      expect(c.ny[0]).toBeCloseTo(0)
      expect(c.depth[0]).toBeCloseTo(5)
    },
  )

  it('keeps the lower id first when the static body has the higher id', () => {
    const { body, physics, step } = setup(NO_GRAVITY)
    const ball = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      velocity: { x: 0, y: 600 },
      shape: circle,
    })
    const floor = body({
      type: 'static',
      position: { x: 0, y: 25 },
      shape: { kind: 'box', width: 200, height: 20 },
    })
    step()
    const c = physics.contacts
    expect(c.a[0]).toBe(ball)
    expect(c.b[0]).toBe(floor)
    expect(c.nx[0]).toBeCloseTo(0)
    expect(c.ny[0]).toBe(1)
  })

  it('gives no impulse to two bodies that already move apart', () => {
    const { a, b, Velocity, physics, step } = overlappingPair(circle, circle)
    Velocity.data.x[a] = -60
    Velocity.data.x[b] = 60
    step()
    expect(physics.contacts.count).toBe(1)
    expect(physics.contacts.impulse[0]).toBe(0)
  })

  it('starts each step with no records', () => {
    const { physics, step } = ballOnFloor(
      { restitution: 1 },
      { restitution: 1 },
    )
    step()
    expect(physics.contacts.count).toBe(1)
    step()
    expect(physics.contacts.count).toBe(0)
  })

  it('records nothing for two static bodies', () => {
    const { body, physics, step } = setup(NO_GRAVITY)
    body({ type: 'static', position: { x: 0, y: 0 }, shape: box })
    body({ type: 'static', position: { x: 5, y: 0 }, shape: box })
    step()
    expect(physics.contacts.count).toBe(0)
  })

  it('resolves a contact that does not fit, and counts it as dropped', () => {
    const { body, physics, pos, step } = overlappingPair(circle, circle, 1)
    const c = body({
      type: 'dynamic',
      position: { x: 100, y: 0 },
      shape: circle,
    })
    const d = body({
      type: 'dynamic',
      position: { x: 115, y: 0 },
      shape: circle,
    })
    step()
    expect(physics.contacts.count).toBe(1)
    expect(physics.contacts.dropped).toBe(1)
    expect(pos(d)[0] - pos(c)[0]).toBeCloseTo(20)
    step()
    expect(physics.contacts.dropped).toBe(0)
  })

  it('has room for 2 contacts for each entity when no size is given', () => {
    const { world, physics } = setup()
    expect(physics.contacts.a.length).toBe(2 * world.capacity)
  })

  it.each([0, -1, 1.5])('refuses %s as the size of the buffer', (size) => {
    expect(() => setup(NO_GRAVITY, size)).toThrow(
      'maxContacts must be a positive integer',
    )
  })

  it('clears the records on destroy', () => {
    const { physics, step } = ballOnFloor()
    step()
    physics.destroy()
    expect(physics.contacts.count).toBe(0)
  })
})

describe('sensors', () => {
  const box = { kind: 'box', width: 20, height: 20 } as const

  it('lets a ball go through a static sensor, and records the contact', () => {
    const { ballId, physics, pos, vel, step } = ballOnFloor(
      {},
      { sensor: true },
    )
    step()
    expect(pos(ballId)).toEqual([0, 10])
    expect(vel(ballId)).toEqual([0, 600])
    const c = physics.contacts
    expect(c.count).toBe(1)
    expect(c.sensor[0]).toBe(1)
    expect(c.depth[0]).toBeCloseTo(5)
    expect(c.impulse[0]).toBe(0)
  })

  it('lets a dynamic sensor go through a static body', () => {
    const { ballId, physics, pos, vel, step } = ballOnFloor({ sensor: true })
    step()
    expect(pos(ballId)).toEqual([0, 10])
    expect(vel(ballId)).toEqual([0, 600])
    expect(physics.contacts.sensor[0]).toBe(1)
  })

  it('records two dynamic sensors that overlap, and moves neither', () => {
    const { body, physics, pos, step } = setup(NO_GRAVITY)
    const a = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: box,
      sensor: true,
    })
    const b = body({
      type: 'dynamic',
      position: { x: 15, y: 0 },
      shape: box,
      sensor: true,
    })
    step()
    expect(pos(a)).toEqual([0, 0])
    expect(pos(b)).toEqual([15, 0])
    expect(physics.contacts.count).toBe(1)
    expect(physics.contacts.sensor[0]).toBe(1)
  })

  it('marks a contact of two solid bodies as not a sensor', () => {
    const { physics, step } = ballOnFloor()
    step()
    expect(physics.contacts.sensor[0]).toBe(0)
  })

  it('reports the same contact in each step that the overlap lasts', () => {
    const { physics, step } = ballOnFloor({}, { sensor: true })
    step()
    step()
    expect(physics.contacts.count).toBe(1)
  })

  it('never tests a static sensor against a static body', () => {
    const { body, physics, step } = setup(NO_GRAVITY)
    body({ type: 'static', position: { x: 0, y: 0 }, shape: box, sensor: true })
    body({ type: 'static', position: { x: 5, y: 0 }, shape: box })
    step()
    expect(physics.contacts.count).toBe(0)
  })

  it('makes the body solid again when a new attach has no sensor', () => {
    const { ballId, physics, vel, step } = ballOnFloor({ sensor: true })
    expect(physics.body.data.flags[ballId]).toBe(1)
    physics.attach(ballId, {
      type: 'dynamic',
      position: { x: 0, y: 0 },
      velocity: { x: 0, y: 600 },
      shape: { kind: 'circle', radius: 10 },
    })
    expect(physics.body.data.flags[ballId]).toBe(0)
    step()
    expect(vel(ballId)[1]).toBeCloseTo(0)
  })
})

describe('collision filter', () => {
  const PLAYER = 1 << 1
  const WALL = 1 << 2

  /** A ball that the floor stopped has no speed. A ball that went through keeps 600. */
  function speedAfterStep(ball: Surface, floor: Surface) {
    const { ballId, physics, vel, step } = ballOnFloor(ball, floor)
    step()
    return { speed: vel(ballId)[1], records: physics.contacts.count }
  }

  it('puts a body on layer 1, and lets it collide with each layer', () => {
    const { ballId, physics } = ballOnFloor()
    expect(physics.body.data.layer[ballId]).toBe(1)
    expect(physics.body.data.collides[ballId]).toBe(0xffffffff)
  })

  it('collides when each body accepts the layer of the other body', () => {
    const { speed, records } = speedAfterStep(
      { layer: PLAYER, collidesWith: WALL },
      { layer: WALL, collidesWith: PLAYER },
    )
    expect(speed).toBeCloseTo(0)
    expect(records).toBe(1)
  })

  it('skips a pair when the dynamic body rejects the layer of the static body', () => {
    const { speed, records } = speedAfterStep(
      { layer: PLAYER, collidesWith: PLAYER },
      { layer: WALL },
    )
    expect(speed).toBe(600)
    expect(records).toBe(0)
  })

  it('skips a pair when the static body rejects the layer of the dynamic body', () => {
    const { speed, records } = speedAfterStep(
      { layer: PLAYER },
      { layer: WALL, collidesWith: WALL },
    )
    expect(speed).toBe(600)
    expect(records).toBe(0)
  })

  it('skips two dynamic bodies that the filter rejects', () => {
    const { body, physics, pos, step } = setup(NO_GRAVITY)
    const bullet = {
      type: 'dynamic',
      shape: { kind: 'circle', radius: 10 },
      layer: PLAYER,
      collidesWith: WALL,
    } as const
    const a = body({ ...bullet, position: { x: 0, y: 0 } })
    const b = body({ ...bullet, position: { x: 15, y: 0 } })
    step()
    expect(pos(a)).toEqual([0, 0])
    expect(pos(b)).toEqual([15, 0])
    expect(physics.contacts.count).toBe(0)
  })

  it('gives a sensor no record for a body that the filter rejects', () => {
    const { records } = speedAfterStep(
      { layer: PLAYER },
      { sensor: true, collidesWith: WALL },
    )
    expect(records).toBe(0)
  })

  it('supports the highest of the 32 layers', () => {
    const top = 1 << 31
    const { speed } = speedAfterStep(
      { layer: top, collidesWith: top },
      { layer: top, collidesWith: top },
    )
    expect(speed).toBeCloseTo(0)
  })

  it('lets a body on no layer collide with nothing', () => {
    const { speed, records } = speedAfterStep({ layer: 0 }, {})
    expect(speed).toBe(600)
    expect(records).toBe(0)
  })
})

describe('the begin and the end of a contact', () => {
  const floorDef = {
    type: 'static',
    position: { x: 0, y: 20 },
    shape: { kind: 'box', width: 2000, height: 20 },
  } as const
  const ballDef = {
    type: 'dynamic',
    position: { x: 0, y: 0 },
    shape: { kind: 'circle', radius: 10 },
  } as const

  /** A ball that rests on a floor under gravity, so the two touch in each step. */
  function restingBall() {
    const s = setup()
    const floor = s.body(floorDef)
    const ball = s.body(ballDef)
    return { ...s, floor, ball }
  }

  it('marks a contact as begun only in its first step', () => {
    const { physics, step } = restingBall()
    step()
    expect(physics.contacts.count).toBe(1)
    expect(physics.contacts.began[0]).toBe(1)
    for (let i = 0; i < 5; i++) {
      step()
      expect(physics.contacts.count).toBe(1)
      expect(physics.contacts.began[0]).toBe(0)
      expect(physics.ended.count).toBe(0)
    }
  })

  it('lists a pair as ended in the first step without the contact', () => {
    const { ballId, physics, step } = ballOnFloor(
      { restitution: 1 },
      { restitution: 1 },
    )
    step()
    expect(physics.ended.count).toBe(0)
    step()
    expect(physics.contacts.count).toBe(0)
    expect(physics.ended.count).toBe(1)
    expect(physics.ended.a[0]).toBe(0)
    expect(physics.ended.b[0]).toBe(ballId)
    step()
    expect(physics.ended.count).toBe(0)
  })

  it('begins a contact again after it ended', () => {
    const { ballId, Position, Velocity, physics, step } = ballOnFloor(
      { restitution: 1 },
      { restitution: 1 },
    )
    step()
    step()
    Position.data.y[ballId] = 0
    Velocity.data.y[ballId] = 600
    step()
    expect(physics.contacts.began[0]).toBe(1)
  })

  it('ends the contacts of a destroyed entity', () => {
    const { world, floor, ball, physics, step } = restingBall()
    step()
    destroyEntity(world, ball)
    step()
    expect(physics.ended.count).toBe(1)
    expect(physics.ended.a[0]).toBe(floor)
    expect(physics.ended.b[0]).toBe(ball)
  })

  it('ends the contacts of a detached body', () => {
    const { ball, physics, step } = restingBall()
    step()
    physics.detach(ball)
    step()
    expect(physics.ended.count).toBe(1)
    expect(physics.ended.b[0]).toBe(ball)
  })

  it('ends the old pair and begins a new one when an id gets a new body', () => {
    const { world, ball, Position, physics, step } = restingBall()
    step()
    const y = Position.data.y[ball]
    destroyEntity(world, ball)
    const reused = createEntity(world)
    expect(reused).toBe(ball)
    physics.attach(reused, { ...ballDef, position: { x: 0, y } })
    step()
    expect(physics.contacts.count).toBe(1)
    expect(physics.contacts.began[0]).toBe(1)
    expect(physics.ended.count).toBe(1)
    expect(physics.ended.b[0]).toBe(ball)
    step()
    expect(physics.contacts.began[0]).toBe(0)
    expect(physics.ended.count).toBe(0)
  })

  it('gives a sensor one begin and one end for one pass of a ball', () => {
    const { physics, step } = ballOnFloor({}, { sensor: true })
    let begins = 0
    let ends = 0
    let steps = 0
    for (let i = 0; i < 10; i++) {
      step()
      steps += physics.contacts.count
      if (physics.contacts.count === 1) begins += physics.contacts.began[0]
      ends += physics.ended.count
    }
    expect(steps).toBeGreaterThan(2)
    expect(begins).toBe(1)
    expect(ends).toBe(1)
  })

  it('tracks each pair of many at the same time', () => {
    const s = setup(undefined, 16)
    s.body(floorDef)
    const balls: number[] = []
    for (let i = 0; i < 12; i++) {
      balls.push(s.body({ ...ballDef, position: { x: i * 25, y: 0 } }))
    }
    s.step()
    expect(s.physics.contacts.count).toBe(12)
    s.step()
    const c = s.physics.contacts
    expect(c.count).toBe(12)
    expect(Array.from(c.began.subarray(0, 12))).toEqual(Array(12).fill(0))
    expect(s.physics.ended.count).toBe(0)

    destroyEntity(s.world, balls[3])
    destroyEntity(s.world, balls[8])
    s.step()
    expect(c.count).toBe(10)
    expect(Array.from(s.physics.ended.b.subarray(0, 2))).toEqual([
      balls[3],
      balls[8],
    ])
    expect(s.physics.ended.count).toBe(2)
  })

  it('forgets the pairs of the last step on destroy', () => {
    const { physics, step } = restingBall()
    step()
    physics.destroy()
    step()
    expect(physics.contacts.began[0]).toBe(1)
    expect(physics.ended.count).toBe(0)
  })
})

describe('the sides that touch', () => {
  const box = { kind: 'box', width: 20, height: 20 } as const
  const floorDef = {
    type: 'static',
    position: { x: 0, y: 25 },
    shape: { kind: 'box', width: 200, height: 20 },
  } as const
  const wallDef = {
    type: 'static',
    position: { x: 25, y: 0 },
    shape: { kind: 'box', width: 20, height: 200 },
  } as const

  it('marks the bottom of a ball and the top of the floor under it', () => {
    const { ballId, physics, step } = ballOnFloor()
    step()
    expect(physics.touching[ballId]).toBe(TOUCH_BOTTOM)
    expect(physics.touching[0]).toBe(TOUCH_TOP)
  })

  it('marks the right of a box and the left of the wall that it hits', () => {
    const { body, physics, step } = setup(NO_GRAVITY)
    const wall = body(wallDef)
    const mover = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      velocity: { x: 600, y: 0 },
      shape: box,
    })
    step()
    expect(physics.touching[mover]).toBe(TOUCH_RIGHT)
    expect(physics.touching[wall]).toBe(TOUCH_LEFT)
  })

  it('marks the left and the top of a body when the other body is there', () => {
    const { body, physics, step } = setup(NO_GRAVITY)
    const mover = body({
      type: 'dynamic',
      position: { x: 50, y: 50 },
      velocity: { x: -600, y: -600 },
      shape: box,
    })
    body({ ...wallDef, position: { x: 25, y: 50 } })
    body({ ...floorDef, position: { x: 50, y: 25 } })
    step()
    expect(physics.touching[mover]).toBe(TOUCH_LEFT | TOUCH_TOP)
  })

  it('marks two sides of a body in a corner', () => {
    const { body, physics, step } = setup(NO_GRAVITY)
    body(floorDef)
    body(wallDef)
    const mover = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      velocity: { x: 600, y: 600 },
      shape: box,
    })
    step()
    expect(physics.touching[mover]).toBe(TOUCH_BOTTOM | TOUCH_RIGHT)
  })

  it('clears the sides in the first step without the contact', () => {
    const { ballId, physics, step } = ballOnFloor(
      { restitution: 1 },
      { restitution: 1 },
    )
    step()
    expect(physics.touching[ballId]).toBe(TOUCH_BOTTOM)
    step()
    expect(physics.touching[ballId]).toBe(0)
    expect(physics.touching[0]).toBe(0)
  })

  it('marks no side for a sensor contact', () => {
    const { ballId, physics, step } = ballOnFloor({}, { sensor: true })
    step()
    expect(physics.contacts.count).toBe(1)
    expect(physics.touching[ballId]).toBe(0)
    expect(physics.touching[0]).toBe(0)
  })

  it('marks the sides of a contact that the buffer dropped', () => {
    const { body, physics, step } = setup(NO_GRAVITY, 1)
    body(floorDef)
    const ball = {
      type: 'dynamic',
      velocity: { x: 0, y: 600 },
      shape: { kind: 'circle', radius: 10 },
    } as const
    const first = body({ ...ball, position: { x: -50, y: 0 } })
    const second = body({ ...ball, position: { x: 50, y: 0 } })
    step()
    expect(physics.contacts.dropped).toBe(1)
    expect(physics.touching[first]).toBe(TOUCH_BOTTOM)
    expect(physics.touching[second]).toBe(TOUCH_BOTTOM)
  })

  it('clears the sides on destroy', () => {
    const { ballId, physics, step } = ballOnFloor()
    step()
    physics.destroy()
    expect(physics.touching[ballId]).toBe(0)
  })
})

describe('a body with a number that is NaN or infinite', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  /**
   * A ball, a box and a floor that touch, and a last body at the same place.
   * Returns the ball, the box and the contacts after three steps.
   */
  function simulateWith(broken: BodyDef | null) {
    const s = setup()
    const surface = { restitution: 0.5, friction: 0.2 }
    const ball = s.body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      velocity: { x: 30, y: 0 },
      shape: { kind: 'circle', radius: 10 },
      ...surface,
    })
    const box = s.body({
      type: 'dynamic',
      position: { x: 15, y: 0 },
      shape: { kind: 'box', width: 20, height: 20 },
      ...surface,
    })
    s.body({
      type: 'static',
      position: { x: 0, y: 18 },
      shape: { kind: 'box', width: 200, height: 20 },
      ...surface,
    })
    if (broken) s.body(broken)

    const counts: number[] = []
    for (let i = 0; i < 3; i++) {
      s.step()
      counts.push(s.physics.contacts.count)
    }
    return {
      ball: [...s.pos(ball), ...s.vel(ball)],
      box: [...s.pos(box), ...s.vel(box)],
      counts,
    }
  }

  const at = { x: 5, y: 5 }
  const { NaN: nan, POSITIVE_INFINITY: inf } = Number
  const circle = { kind: 'circle', radius: 10 } as const
  const square = { kind: 'box', width: 20, height: 20 } as const

  const broken: Array<[string, Partial<BodyDef>]> = [
    ['x of the position', { position: { x: nan, y: 5 } }],
    ['y of the position', { position: { x: 5, y: nan } }],
    ['position', { position: { x: nan, y: nan } }],
    ['velocity', { velocity: { x: nan, y: 0 } }],
    ['infinite velocity', { velocity: { x: inf, y: 0 } }],
    ['infinite velocity up', { velocity: { x: 0, y: -inf } }],
    ['restitution', { restitution: nan }],
    ['friction', { friction: nan }],
  ]
  const cases = (['dynamic', 'static'] as const).flatMap((type) =>
    [circle, square].flatMap((shape) =>
      broken.map(
        ([name, def]) =>
          [type, shape.kind, name, { type, position: at, shape, ...def }] as [
            string,
            string,
            string,
            BodyDef,
          ],
      ),
    ),
  )
  const badSizes: Array<[string, string, string, BodyDef]> = [
    [
      'static',
      'circle',
      'radius',
      { type: 'static', position: at, shape: { ...circle, radius: nan } },
    ],
    [
      'static',
      'box',
      'height',
      { type: 'static', position: at, shape: { ...square, height: nan } },
    ],
    [
      'dynamic',
      'box',
      'mass that is too small',
      { type: 'dynamic', position: at, shape: square, mass: 1e-40 },
    ],
  ]

  it.each([...cases, ...badSizes])(
    'changes no other body: %s %s, %s',
    (_type, _shape, _name, def) => {
      expect(simulateWith(def)).toEqual(simulateWith(null))
    },
  )

  it('has bodies that touch in the simulation above', () => {
    const { ball, box, counts } = simulateWith(null)
    // The ball and the box touch in the first step, and then move apart.
    expect(counts).toEqual([3, 2, 2])
    expect([...ball, ...box].every(Number.isFinite)).toBe(true)
    // The same body with good numbers does change them.
    expect(
      simulateWith({ type: 'static', position: at, shape: square }),
    ).not.toEqual(simulateWith(null))
  })

  it('collides again when its numbers are finite', () => {
    const s = setup(NO_GRAVITY)
    const def = { type: 'dynamic', position: at, shape: circle } as const
    const id = s.body({ ...def, position: { x: nan, y: 5 } })
    s.body(def)
    s.step()
    expect(s.physics.contacts.count).toBe(0)

    s.Position.data.x[id] = 0
    s.step()
    expect(s.physics.contacts.count).toBe(1)
  })

  it('warns one time in development, and names the entity', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('__DEV__', true)
    simulateWith(null)
    expect(warn).not.toHaveBeenCalled()

    simulateWith({
      type: 'dynamic',
      position: { x: nan, y: 5 },
      shape: circle,
    })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toMatch(/entity 3 .*position \(NaN, /)
  })
})

describe('body lifecycle', () => {
  it('stops the simulation of a detached body', () => {
    const { body, physics, pos, step } = setup()
    const id = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'circle', radius: 1 },
    })
    step()
    const before = pos(id)
    physics.detach(id)
    step()
    expect(pos(id)).toEqual(before)
  })

  it('skips a destroyed entity, and gives its reused id no body', () => {
    const { world, Position, Velocity, body, vel, step } = setup()
    const id = body({
      type: 'dynamic',
      position: { x: 0, y: 0 },
      shape: { kind: 'circle', radius: 1 },
    })
    destroyEntity(world, id)
    step()
    const reused = createEntity(world)
    expect(reused).toBe(id)
    addComponent(world, reused, Position)
    addComponent(world, reused, Velocity)
    step()
    expect(vel(reused)).toEqual([0, 0])
  })
})
