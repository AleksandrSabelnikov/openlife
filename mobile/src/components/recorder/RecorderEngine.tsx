// Recorder engine (P0 crash recovery, PHASE 4).
//
// expo-audio SDK 58 создаёт нативный AVAudioRecorder в КОНСТРУКТОРЕ
// (AudioModule.AudioRecorder → AudioUtils.createRecorder →
// AVAudioRecorder(fileURL:settings:)) — то есть в момент mount хука
// `useAudioRecorder`. Поэтому:
//
//   RecorderEngine (корень, всегда смонтирован)
//     └─ <RecorderNative/> — только после armed (первый явный «Записать»)
//
// До armed приложение НИКОГДА не трогает AVAudioSession/AVAudioRecorder:
// нет setAudioModeAsync, нет prepare, нет разрешения микрофона при старте.
// После создания движок живёт до выхода из приложения (запись не
// прерывается при навигации Record → Сегодня → Загрузка).

import { useEffect } from 'react'
import {
  useAudioRecorder,
  AudioQuality,
  IOSOutputFormat,
  type RecordingOptions,
} from 'expo-audio'
import { File } from 'expo-file-system'
import * as store from '../../services/recorder'
import { bootLog } from '../../services/bootLog'
import { prepareRecordingSession } from '../../services/audio/recordingSession'

// 64 kbps AAC mono 44.1 kHz — small enough for long takes over cellular,
// clean enough for Whisper (the backend normalizes to 16 kHz WAV).
// Written to the document directory: safe from cache eviction, so a pending
// take survives app restarts.
const RECORDING_OPTIONS: RecordingOptions = {
  directory: 'document',
  extension: '.m4a',
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
  android: {
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.MEDIUM,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: 'audio/webm',
    bitsPerSecond: 64000,
  },
}

function fileSizeOfReal(uri: string | null): number {
  if (!uri) return 0
  try {
    return new File(uri).info().size ?? 0
  } catch {
    return 0
  }
}

/** Native engine, loaded by RecorderHost only after permission is granted. */
export function RecorderEngine() {
  const rec = store.useRecorder()
  const recorder = useAudioRecorder(RECORDING_OPTIONS, (status) => {
    if (status.hasError) {
      store.onTakeError(status.error)
      return
    }
    if (status.isFinished) {
      store.onTakeStopped(status.url, fileSizeOfReal(status.url))
    }
  })
  // Attach the engine to the store for the component's lifetime.
  useEffect(() => {
    const detach = store.attachEngine({
      isAvailable: true,
      prepare: () => prepareRecordingSession(() => recorder.prepareToRecordAsync()),
      record: () => recorder.record(),
      pause: () => recorder.pause(),
      stop: async () => {
        await recorder.stop()
      },
      getStatus: (): store.EngineStatus => {
        try {
          const s = recorder.getStatus()
          return {
            isRecording: s.isRecording,
            durationMillis: s.durationMillis,
            fileSize: s.fileSize,
            url: s.url,
            metering: s.metering ?? null,
          }
        } catch {
          return { isRecording: false, durationMillis: 0, fileSize: 0, url: null, metering: null }
        }
      },
    })
    bootLog('AUDIO_ENGINE_READY', 'attached')
    return detach
  }, [recorder])

  // 10 Hz poll while a take is live: feeds the timer, file size, the meter
  // (→ dot visualization) and verifies requested resumes.
  const live = rec.state === 'recording' || rec.state === 'paused'
  useEffect(() => {
    if (!live) return
    const id = setInterval(() => {
      try {
        const s = recorder.getStatus()
        store.tick({
          isRecording: s.isRecording,
          durationMillis: s.durationMillis,
          fileSize: s.fileSize,
          url: s.url,
          metering: s.metering ?? null,
        })
      } catch {
        store.onTakeError(null)
      }
    }, 100)
    return () => clearInterval(id)
  }, [live, recorder])

  return null
}
