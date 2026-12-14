"""Frozen pricing, protocol and writing authorization settings."""
from app.domain.model_usage.contracts import ModelPolicy
from app.domain.model_usage.sol_policy import DEFAULT_MODEL as MODEL, STANDARD_PRICE_VERSION as PRICE_VERSION, standard_price

POLICY_VERSION = 'writing-live-consent-v2'
MAX_INPUT = 100_000
SCI_INITIAL_MAX_INPUT = 200_000
MAX_OUTPUT = 12000
PROTOCOL_ALLOWANCE = 4096
MAX_POSTS = 6
MAX_CORRECTIONS = 2
# One source for the consent manifest and the preview disclosure.
ENDPOINT = 'https://api.openai.com/v1/responses'
EXTERNAL_STORAGE_NOTICE = 'OpenAI stores background responses; selected material is transmitted externally.'

def policy():
    return ModelPolicy(model=MODEL, prompt_version='sci-writing-v2', max_output_tokens=MAX_OUTPUT,
        output_format='manuscript_writing_v2', price=standard_price())

def installed_policy():
    return policy()


def input_limit(version=None, *, sci_initial=False):
    ceiling = SCI_INITIAL_MAX_INPUT if sci_initial else MAX_INPUT
    if version is None:
        return ceiling
    return min(ceiling, version['bundle']['models']['writing']['execution']['input_token_allowance'])


def call_estimate(version=None, *, sci_initial=False):
    """Per-call projection available before any draft or writing bundle exists."""
    from app.domain.model_usage.pricing import reserve_micro_usd
    model = ModelPolicy.model_validate(version['bundle']['models']['writing']['execution']['policy']) if version else policy()
    return reserve_micro_usd(model, input_limit(version, sci_initial=sci_initial))


def capabilities(version=None, *, sci_initial=False):
    from app.core.config import local_config
    config=local_config()
    configured=bool(config.get('OPENAI_API_KEY_FILE') or config.get('OPENAI_API_KEY'))
    execution=version['bundle']['models']['writing']['execution'] if version else None
    models=version['bundle']['models'] if version else None
    return dict(real_calls_enabled=config.get('PAPERASSIST_ENV')!='test' and config.get('PAPERASSIST_WRITING_LIVE_ENABLED')=='1' and configured and (models is None or models['real_calls_enabled']),
                credential_status='configured_unverified' if configured else 'missing',
                model=execution['policy']['model'] if execution else MODEL,
                price_version=execution['policy']['price']['version'] if execution else PRICE_VERSION,
                max_input_tokens=input_limit(version, sci_initial=sci_initial),
                writing_call_estimate_micro_usd=call_estimate(version, sci_initial=sci_initial),
                max_output_tokens=execution['policy']['max_output_tokens'] if execution else MAX_OUTPUT,
                batch_max_posts=models['batch_max_posts'] if models else MAX_POSTS,
                publish_requires_review=True,
                provider=ENDPOINT,storage_scope=EXTERNAL_STORAGE_NOTICE)
