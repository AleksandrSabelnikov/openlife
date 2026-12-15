import {useEffect, useRef} from 'react'

export function useSiteMotion() {
    const site = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const root = site.current!
        const media = matchMedia('(prefers-reduced-motion: reduce)')
        const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('#site-nav a[href^="#"], .site-footer a[href="#questions"]'))
        const chapters = links.map(link => root.querySelector<HTMLElement>(link.hash)!)
        const header = root.querySelector<HTMLElement>('.site-header')!
        let frame = 0
        let current = -1
        function measure() {
            frame = 0
            const height = document.documentElement.scrollHeight - innerHeight
            const progress = height > 0 ? Math.max(0, Math.min(1, scrollY / height)) : 0
            let active = -1
            chapters.forEach((section, i) => {
                if (section.getBoundingClientRect().top <= innerHeight * .42) active = i
            })
            if (progress === 1) active = chapters.length - 1
            header.style.setProperty('--reading', String(progress))
            if (active !== current) {
                links[current]?.removeAttribute('aria-current')
                links[active]?.setAttribute('aria-current','location')
                current = active
            }
        }
        function schedule() {
            if (!frame) frame = requestAnimationFrame(measure)
        }

        const animations = new Set<Animation>()
        const reveal = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue
                reveal.unobserve(entry.target)
                if (media.matches || entry.boundingClientRect.top < 0) continue
                const later = entry.target.matches(':nth-child(2)') && innerWidth > 760
                const animation = entry.target.animate([
                    {opacity:0, transform:'translateY(16px)'},
                    {opacity:1, transform:'translateY(0)'},
                ], {duration:620, delay:later ? 80 : 0, easing:'cubic-bezier(.16,1,.3,1)', fill:'backwards'})
                animations.add(animation)
                animation.onfinish = () => animations.delete(animation)
            }
        }, {rootMargin:'0px 0px -3% 0px'})
        function stopMotion() {
            animations.forEach(a => a.cancel())
            animations.clear()
        }
        root.querySelectorAll('.site-chapter > :not(dialog), .site-questions > div').forEach(el => reveal.observe(el))
        const sizes = new ResizeObserver(schedule)
        sizes.observe(root)
        window.addEventListener('scroll', schedule, {passive:true})
        window.addEventListener('resize', schedule)
        media.addEventListener('change', stopMotion)
        measure()
        return () => {
            cancelAnimationFrame(frame)
            sizes.disconnect()
            reveal.disconnect()
            stopMotion()
            window.removeEventListener('scroll', schedule)
            window.removeEventListener('resize', schedule)
            media.removeEventListener('change', stopMotion)
        }
    }, [])
    return site
}
