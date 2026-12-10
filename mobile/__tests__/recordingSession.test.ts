import { setAudioModeAsync } from 'expo-audio'
import { prepareRecordingSession } from '../src/services/audio/recordingSession'

jest.mock('expo-audio', () => ({ setAudioModeAsync: jest.fn() }))

it('sets the iOS-compatible recording mode before preparing', async () => {
  const configure = jest.mocked(setAudioModeAsync)
  let finish!: () => void
  configure.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const prepare = jest.fn().mockResolvedValue(undefined)

  const starting = prepareRecordingSession(prepare)
  expect(configure).toHaveBeenLastCalledWith({ allowsRecording: true, playsInSilentMode: true })
  expect(prepare).not.toHaveBeenCalled()
  finish()
  await starting
  expect(prepare).toHaveBeenCalledTimes(1)
})

it('does not prepare a recorder when configuring the session fails', async () => {
  jest.mocked(setAudioModeAsync).mockRejectedValueOnce(new Error('audio session unavailable'))
  const prepare = jest.fn()
  await expect(prepareRecordingSession(prepare)).rejects.toThrow('audio session unavailable')
  expect(prepare).not.toHaveBeenCalled()
})
