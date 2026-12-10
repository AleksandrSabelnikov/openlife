import { setAudioModeAsync } from 'expo-audio'

export async function prepareRecordingSession(prepare: () => Promise<void>): Promise<void> {
  // Expo Audio on iOS rejects allowsRecording unless the session also
  // supports silent mode, independent of the microphone permission.
  await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
  await prepare()
}
