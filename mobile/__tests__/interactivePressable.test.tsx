import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { Animated, Text } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { InteractivePressable } from '../src/components/ui/InteractivePressable'

jest.mock('react-native-reanimated', () => ({ useReducedMotion: jest.fn().mockReturnValue(true) }))

afterEach(() => {
  jest.mocked(useReducedMotion).mockReturnValue(true)
  jest.restoreAllMocks()
})

it('keeps visible feedback and invokes the action when system motion is reduced', async () => {
  const action = jest.fn()
  await render(
    <InteractivePressable
      accessibilityRole="button"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      onPress={action}
    >
      <Text>Записать</Text>
    </InteractivePressable>,
  )

  const button = screen.getByRole('button', { name: 'Записать' })
  await fireEvent(button, 'pressIn')
  expect(button).toHaveStyle({ opacity: 0.7 })
  await fireEvent(button, 'pressOut')
  expect(button).toHaveStyle({ opacity: 1 })
  await fireEvent.press(button)
  expect(action).toHaveBeenCalledTimes(1)
})

it('does not trigger disabled actions', async () => {
  const action = jest.fn()
  await render(
    <InteractivePressable accessibilityRole="button" disabled onPress={action}>
      <Text>Записать</Text>
    </InteractivePressable>,
  )
  await fireEvent.press(screen.getByRole('button', { name: 'Записать' }))
  expect(action).not.toHaveBeenCalled()
})

it('animates the press and release via the native driver when motion is enabled', async () => {
  jest.mocked(useReducedMotion).mockReturnValue(false)
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(), stop: jest.fn(), reset: jest.fn(),
  })
  await render(
    <InteractivePressable accessibilityRole="button" onPress={() => {}}>
      <Text>Продолжить</Text>
    </InteractivePressable>,
  )

  const button = screen.getByRole('button', { name: 'Продолжить' })
  await fireEvent(button, 'pressIn')
  expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 0.97, useNativeDriver: true }))
  await fireEvent(button, 'pressOut')
  expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, useNativeDriver: true }))
})
