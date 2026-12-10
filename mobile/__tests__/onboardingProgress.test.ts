import {
  nextOnboardingProgress, ONBOARDING_COMPLETE, readOnboardingProgress,
} from '../src/services/onboardingProgress'

it('treats the state after the last form as completion, including after reload', () => {
  expect(nextOnboardingProgress(3)).toBe(ONBOARDING_COMPLETE)
  expect(nextOnboardingProgress(ONBOARDING_COMPLETE)).toBe(ONBOARDING_COMPLETE)
  expect(readOnboardingProgress(4)).toBe(ONBOARDING_COMPLETE)
})

it.each([undefined, null, NaN, -1, 5, 1.5, '4'])('falls back to the first form for %p', value => {
  expect(readOnboardingProgress(value)).toBe(0)
})
