import { authUiMessages } from './authUiMessages'
import { createI18n } from './core'
import { rootMessages } from './rootMessages'
import { waitPolicyMessages } from './waitPolicyMessages'

export { DEFAULT_LOCALE, apiError, isLocale, message, setLocale, type Locale } from './core'
export const {safeError, useI18n} = createI18n({...waitPolicyMessages, ...authUiMessages, ...rootMessages})
