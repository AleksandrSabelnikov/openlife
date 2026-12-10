import React, { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { Redirect, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Button, OLText, Skeleton, Surface } from '../../components/ui/primitives'
import { BottomSheet, Input, Modal, Segmented, toast } from '../../components/ui/controls'
import { KeyboardScreen, formScroll } from '../../components/ui/KeyboardScreen'
import { VoiceOrb } from '../../components/voice/VoiceOrb'
import { useTheme } from '../../theme/ThemeProvider'

export default function Playground() {
  const { c } = useTheme()
  const router = useRouter()
  const [field, setField] = useState('')
  const [panel, setPanel] = useState('')
  const [sample, setSample] = useState('idle')
  if (!__DEV__) return <Redirect href="/today" />
  return <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
    <KeyboardScreen><ScrollView {...formScroll} contentContainerStyle={{ gap: 16, padding: 20 }}>
      <OLText variant="display">Компоненты</OLText>
      <OLText variant="caption">Локальный предпросмотр · без сохранения и записи</OLText>
      <Input label="Проверка клавиатуры" value={field} onChangeText={setField} multiline />
      <Segmented value={sample} onChange={setSample} segments={[{value:'idle',label:'Пусто'},{value:'loading',label:'Загрузка'},{value:'error',label:'Ошибка'}]} />
      <Surface style={{ gap: 12, padding: 16 }}>
        {sample === 'loading' ? <Skeleton width="100%" height={64} /> : <OLText>{sample === 'error' ? 'Не удалось загрузить данные' : 'Здесь появятся записи'}</OLText>}
        <VoiceOrb size={150} state={sample === 'loading' ? 'connecting' : 'idle'} />
      </Surface>
      <Button onPress={() => setPanel('sheet')}>Открыть панель</Button>
      <Button variant="secondary" onPress={() => setPanel('dialog')}>Диалог</Button>
      <Button variant="ghost" onPress={() => toast('Пример сообщения', 'info')}>Уведомление</Button>
      <Button disabled>Недоступно</Button>
      <Button onPress={() => router.dismissTo('/more')}>Закрыть</Button>
    </ScrollView></KeyboardScreen>
    <BottomSheet title="Панель" open={panel === 'sheet'} onClose={() => setPanel('')}><View style={{padding:16}}><Input label="Поле в панели" /></View></BottomSheet>
    <Modal title="Пример диалога" open={panel === 'dialog'} onClose={() => setPanel('')}><Button onPress={() => setPanel('')}>Готово</Button></Modal>
  </SafeAreaView>
}
