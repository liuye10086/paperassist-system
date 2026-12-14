"""Exact numeric profiles shared by data review and the isolated statistics runner."""
from decimal import Decimal, localcontext
from fractions import Fraction
from math import isfinite
import re
import statistics


METRICS = ('mean', 'std', 'min', 'max', 'q1', 'median', 'q3', 'iqr')


def checked_binary64(value, lexical):
    if re.fullmatch(r'[+-]?[0-9]+', lexical) and value.copy_abs() > 2**53 - 1:
        raise ValueError('的整数超过安全精度范围（±9007199254740991）。')
    number = float(value)
    if not isfinite(number) or (number == 0 and value != 0):
        raise ValueError('超出可表示的数值范围。')
    return number


def decimal_label(value):
    if value == 0:
        return '0'
    # Do not use normalize(): it rounds through the current decimal context.
    sign, digits, exponent = value.as_tuple()
    digits = list(digits)
    while len(digits) > 1 and digits[-1] == 0:
        digits.pop()
        exponent += 1
    canonical = Decimal((sign, tuple(digits), exponent))
    return format(canonical, 'f') if -20 <= canonical.adjusted() <= 20 else str(canonical)


def fence_label(value):
    # Fractions built from binary64 have power-of-two denominators. This
    # precision covers the exact decimal expansion including subnormal values.
    with localcontext() as context:
        context.prec = 2000
        return decimal_label(Decimal(value.numerator) / Decimal(value.denominator))


def numeric_profile(cells):
    if not cells:
        return None, [], []
    values, precision = [], []
    for cell in cells:
        exact = Decimal(cell.value)
        try:
            values.append(checked_binary64(exact, cell.value))
        except (ArithmeticError, ValueError):
            precision.append(cell)
    result = dict(status='unavailable' if precision else 'ok', n=len(cells),
        **{metric: None for metric in METRICS}, lower_fence=None, upper_fence=None,
        outlier_count=0, warnings=[])
    if precision:
        result['warnings'] = ['numeric_precision', 'numeric_unavailable']
        return result, [], precision
    ordered = sorted(values)
    def quartile(quarter):
        index, remainder = divmod((len(ordered) - 1) * quarter, 4)
        return ((4 - remainder) * Fraction(ordered[index]) + remainder * Fraction(ordered[min(index + 1, len(ordered) - 1)])) / 4
    q1, median, q3 = (quartile(q) for q in (1, 2, 3))
    lower, upper = q1 - (q3 - q1) * Fraction(3, 2), q3 + (q3 - q1) * Fraction(3, 2)
    def metric(name, calculate):
        try:
            value = float(calculate())
            if isfinite(value):
                result[name] = value
                return
        except (ArithmeticError, ValueError):
            pass
        if 'metric_unavailable' not in result['warnings']:
            result['warnings'].append('metric_unavailable')
    for name, value in (('q1', q1), ('median', median), ('q3', q3), ('iqr', q3-q1)):
        metric(name, lambda value=value: value)
    metric('mean', lambda: statistics.mean(ordered))
    if len(ordered) < 2:
        result['warnings'].append('std_insufficient')
    else:
        metric('std', lambda: statistics.stdev(ordered))
    result.update(min=ordered[0], max=ordered[-1], lower_fence=fence_label(lower), upper_fence=fence_label(upper))
    outliers = [cell for cell, value in zip(cells, values) if value < lower or value > upper]
    result['outlier_count'] = len(outliers)
    return result, outliers, precision
