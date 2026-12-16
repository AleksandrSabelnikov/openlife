import type {ReactNode} from 'react'
import {motion, useReducedMotion} from 'motion/react'

export function Selection({group, active, line = false, children}: {
    group: string; active: boolean; line?: boolean; children?: ReactNode
}) {
    const reduced = useReducedMotion()
    return <>
        {active && <motion.span aria-hidden="true" layoutId={group} initial={false}
            className={line ? 'selection-line' : 'selection-pill'}
            transition={reduced ? {duration: 0} : {type: 'spring', stiffness: 480, damping: 39}}/>}
        {line ? children : <span className="selection-label">{children}</span>}
    </>
}
