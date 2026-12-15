"""Frozen-price integer estimates, preserving uncertainty rather than zeroing it."""
from app.domain.model_usage.contracts import MAX_ACCOUNTED_MICRO_USD, MAX_MICRO_USD
from app.domain.model_usage.sol_policy import (
    ADMIN_STANDARD_PRICE_PREFIX, GPT_62_SOL, GPT_62_SOL_LONG_INPUT_THRESHOLD, GPT_62_SOL_STANDARD_PRICE_VERSION,
)

MILLION = 1_000_000
CACHE_WRITE_TTL_FIELDS = frozenset({'ttl_30m_tokens', 'ttl_12h_tokens'})


def _ceil_micro(numerator):
    return (numerator + MILLION - 1) // MILLION


def _valid_count(count):
    return type(count) is int and 0 <= count <= MAX_MICRO_USD


def _token_rates(price, input_tokens):
    regular = price.input_micro_usd_per_million
    cached = price.cached_input_micro_usd_per_million
    writes = price.cache_write_micro_usd_per_million or 0
    output = price.output_micro_usd_per_million
    # This published Standard price charges the long rates for the whole request.
    standard = price.version == GPT_62_SOL_STANDARD_PRICE_VERSION or price.version.startswith(ADMIN_STANDARD_PRICE_PREFIX)
    if (price.model == GPT_62_SOL and standard
            and input_tokens > GPT_62_SOL_LONG_INPUT_THRESHOLD):
        return regular * 2, cached * 2, writes * 2, output * 3 // 2
    return regular, cached, writes, output


def reserve_micro_usd(policy, input_token_allowance, tool_reserve_micro_usd=0):
    """Quote the maximum token cost at the frozen rates for the usage preview."""
    regular_rate, cached_rate, write_rate, output_rate = _token_rates(policy.price, input_token_allowance)
    amount = _ceil_micro(input_token_allowance * max(regular_rate, cached_rate, write_rate)
                         + policy.max_output_tokens * output_rate)
    return amount + tool_reserve_micro_usd


def reliable_token_estimate(price, measured, tool_cost_micro_usd):
    """Price only proven categories. A rough full estimate still belongs to the original usage record."""
    amount = measured['estimated_cost_micro_usd']
    if measured['reason_code'] in (None, 'tool_cost_unknown'):
        return amount - (tool_cost_micro_usd or 0) if amount is not None else None
    if measured['reason_code'] not in ('usage_missing', 'price_unsupported'):
        return None
    usage = measured['provider_usage'] or {}
    inputs = usage.get('input_tokens')
    if inputs is None:  # The input threshold can change even the output rate.
        return None
    regular_rate, cached_rate, write_rate, output_rate = _token_rates(price, inputs)
    details = usage.get('input_tokens_details', {})
    cached = details.get('cached_tokens', 0)
    written = details.get('cache_write_tokens', 0)
    classified = {'cached_tokens', 'cache_write_tokens'} <= details.keys()
    regular = inputs - cached - written if classified else 0
    if 'cache_write_tokens_details' in details:
        # A partial breakdown cannot establish the TTL of the remaining writes.
        written = details['cache_write_tokens_details'].get('ttl_30m_tokens', 0)
    return _ceil_micro(regular * regular_rate + cached * cached_rate + written * write_rate
                       + usage.get('output_tokens', 0) * output_rate)


def estimate_usage(price, usage, *, tools=None, tool_cost_micro_usd=None):
    result = {'provider_usage': None, 'estimated_cost_micro_usd': None,
              'usage_status': 'pending', 'reason_code': 'usage_missing'}
    if not isinstance(usage, dict):
        return result
    allowed = {'input_tokens', 'output_tokens', 'total_tokens',
               'input_tokens_details', 'output_tokens_details'}
    detail_fields = {'input_tokens_details': {'cached_tokens', 'cache_write_tokens', 'cache_write_tokens_details'},
                     'output_tokens_details': {'reasoning_tokens'}}
    clean, unsupported, invalid = {}, bool(set(usage) - allowed), False
    for name, value in usage.items():
        if name not in allowed:
            continue
        if name in detail_fields:
            if value is None:
                continue
            if not isinstance(value, dict):
                invalid = True
                continue
            unsupported |= bool(set(value) - detail_fields[name])
            clean[name] = {}
            for key, count in value.items():
                if key not in detail_fields[name]:
                    continue
                if key == 'cache_write_tokens_details':
                    if not isinstance(count, dict):
                        invalid = True
                        continue
                    unsupported |= bool(count.keys() - CACHE_WRITE_TTL_FIELDS)
                    breakdown = {}
                    for ttl in count.keys() & CACHE_WRITE_TTL_FIELDS:
                        if _valid_count(count[ttl]):
                            breakdown[ttl] = count[ttl]
                        else:
                            invalid = True
                    clean[name][key] = breakdown
                elif not _valid_count(count):
                    invalid = True
                else:
                    clean[name][key] = count
        elif not _valid_count(value):
            invalid = True
        else:
            clean[name] = value
    result['provider_usage'] = clean
    if invalid:
        result['reason_code'] = 'usage_invalid'
        return result
    complete = 'input_tokens' in clean and 'output_tokens' in clean
    if 'input_tokens' not in clean and 'output_tokens' not in clean:
        return result
    inputs, outputs = clean.get('input_tokens', 0), clean.get('output_tokens', 0)
    details = clean.get('input_tokens_details', {})
    cached, written = details.get('cached_tokens', 0), details.get('cache_write_tokens', 0)
    reasoning = clean.get('output_tokens_details', {}).get('reasoning_tokens', 0)
    if (cached + written > inputs or reasoning > outputs
            or (complete and 'total_tokens' in clean and clean['total_tokens'] != inputs + outputs)):
        result['reason_code'] = 'usage_invalid'
        return result
    breakdown = details.get('cache_write_tokens_details')
    if breakdown is not None:
        known_writes = sum(breakdown.values())
        complete_breakdown = CACHE_WRITE_TTL_FIELDS <= breakdown.keys()
        if cached + known_writes > inputs or ('cache_write_tokens' in details and (
                known_writes > written or (complete_breakdown and known_writes != written))):
            result['reason_code'] = 'usage_invalid'
            return result
        # The frozen rate covers 30-minute writes. A billable 12-hour category needs its own rate.
        if breakdown.get('ttl_12h_tokens', 0):
            result['reason_code'] = 'price_unsupported'
            return result
        complete = complete and complete_breakdown
    if written and price.cache_write_micro_usd_per_million is None:
        result['reason_code'] = 'price_unsupported'
        return result
    # Missing billable cache categories are not evidence that their counts are zero.
    complete = complete and (inputs == 0 or {'cached_tokens', 'cache_write_tokens'} <= details.keys())
    regular_rate, cached_rate, write_rate, output_rate = _token_rates(price, inputs)
    amount = _ceil_micro((inputs - cached - written) * regular_rate
        + cached * cached_rate + written * write_rate + outputs * output_rate)
    if tool_cost_micro_usd is not None:
        if type(tool_cost_micro_usd) is not int or not 0 <= tool_cost_micro_usd <= MAX_ACCOUNTED_MICRO_USD:
            result['reason_code'] = 'tool_cost_invalid'
            return result
        amount += tool_cost_micro_usd
    if amount > MAX_ACCOUNTED_MICRO_USD:
        result['reason_code'] = 'amount_out_of_range'
        return result
    result['estimated_cost_micro_usd'] = amount
    if not complete:
        result['reason_code'] = 'usage_missing'
    elif unsupported:
        result['reason_code'] = 'usage_unsupported'
    elif tools and tool_cost_micro_usd is None:
        result['reason_code'] = 'tool_cost_unknown'
    else:
        result.update(usage_status='estimated', reason_code=None)
    return result
