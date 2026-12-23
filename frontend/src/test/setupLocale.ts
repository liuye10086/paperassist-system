import { beforeEach } from 'vitest'
import { setLocale } from '../shared/i18n/core'

// Component fixtures use Chinese labels independently of the public site's default.
beforeEach(() => setLocale('zh-CN'))
