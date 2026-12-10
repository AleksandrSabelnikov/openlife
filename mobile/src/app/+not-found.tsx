// Нераспознанный маршрут: вернуть на вход (web: unknown path → login/app).

import React from 'react'
import {View} from 'react-native'
import {Link} from 'expo-router'
import {OLText} from '../components/ui/primitives'
import {useTheme} from '../theme/ThemeProvider'

export default function NotFoundScreen() {
    const {c} = useTheme()
    return (
        <View style={{
            flex: 1,
            backgroundColor: c.bg,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            padding: 24
        }}>
            <OLText variant="title" color={c.ink}>
                Страница не найдена
            </OLText>
            <OLText variant="body" color={c.muted}>
                Такого экрана нет.
            </OLText>
            <Link href="/today" asChild>
                <OLText variant="subStrong" color={c.accent}>
                    Перейти на «Сегодня»
                </OLText>
            </Link>
        </View>
    )
}
