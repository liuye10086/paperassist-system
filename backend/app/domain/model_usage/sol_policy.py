"""Installed default model and its Standard token pricing."""
from app.domain.model_usage.contracts import PriceSnapshot

GPT_62_SOL = 'gpt-6.2-sol'
GPT_62_SOL_STANDARD_PRICE_VERSION = 'openai-standard-2026-12-10-gpt-6.2-sol'
GPT_62_SOL_LONG_INPUT_THRESHOLD = 272_000
ADMIN_STANDARD_PRICE_PREFIX = 'admin-standard-'

DEFAULT_MODEL = GPT_62_SOL
LEGACY_SOL_MODEL = 'gpt-6.1-sol'
STANDARD_PRICE_DATE = '2026-12-10'
STANDARD_PRICE_VERSION = GPT_62_SOL_STANDARD_PRICE_VERSION


def standard_price():
    return PriceSnapshot(
        version=STANDARD_PRICE_VERSION,
        model=DEFAULT_MODEL,
        input_micro_usd_per_million=2_000_000,
        cached_input_micro_usd_per_million=100_000,
        output_micro_usd_per_million=10_000_000,
        cache_write_micro_usd_per_million=2_500_000,
    )
