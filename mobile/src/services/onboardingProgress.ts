export const ONBOARDING_COMPLETE = 4
export type OnboardingProgress = 0 | 1 | 2 | 3 | typeof ONBOARDING_COMPLETE

/** The API stores 4 for completion; there is no corresponding form card. */
export function readOnboardingProgress(value: unknown): OnboardingProgress {
  switch (value) {
    case 1:
    case 2:
    case 3:
    case ONBOARDING_COMPLETE:
      return value
    default:
      return 0
  }
}

export function nextOnboardingProgress(step: OnboardingProgress): OnboardingProgress {
  return step === ONBOARDING_COMPLETE ? step : readOnboardingProgress(step + 1)
}
