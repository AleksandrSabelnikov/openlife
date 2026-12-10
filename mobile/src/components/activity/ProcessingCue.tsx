import React from 'react'
import Animated, {FadeIn, useReducedMotion} from 'react-native-reanimated'
import {useTheme} from '../../theme/ThemeProvider'
import {Button, OLText} from '../ui/primitives'

const reveal = FadeIn.duration(180)

/** Replace the label, not the surrounding layout. Never animate the timer itself. */
export function ProcessingCue({label, detail}: { label: string; detail?: string }) {
    const {c} = useTheme()
    const reduceMotion = useReducedMotion()
    return (
        <Animated.View key={label} entering={reduceMotion ? undefined : reveal} style={{gap: 4, minHeight: 28}}>
            <OLText variant="title" accessibilityLiveRegion="polite" style={{textAlign: 'center'}}>{label}</OLText>
            {detail ? <OLText variant="caption" color={c.muted} style={{textAlign: 'center'}}>{detail}</OLText> : null}
        </Animated.View>
    )
}

export function ProcessingAction({ready, onPress}: { ready: boolean; onPress: () => void }) {
    const reduceMotion = useReducedMotion()
    return (
        <Animated.View key={String(ready)} entering={ready && !reduceMotion ? reveal : undefined}>
            <Button fullWidth variant={ready ? 'accent' : 'secondary'} style={{minHeight: 48, borderRadius: 999}}
                    onPress={onPress}>
                {ready ? 'Открыть протокол' : 'Подробнее об обработке'}
            </Button>
        </Animated.View>
    )
}
