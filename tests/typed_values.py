"""Compare decoded values by JSON type and retain the order of arrays."""
from copy import deepcopy


def same_json(actual, expected):
    # Python equates True with 1 and False with 0, including in nested values.
    # Keep JSON numbers comparable across integer and exponent spellings.
    if type(expected) in (int, float):
        return type(actual) in (int, float) and actual == expected
    if type(actual) is not type(expected):
        return False
    if isinstance(expected, dict):
        return actual.keys() == expected.keys() and all(same_json(actual[k], v) for k, v in expected.items())
    if isinstance(expected, list):
        return len(actual) == len(expected) and all(same_json(a, b) for a, b in zip(actual, expected, strict=True))
    return actual == expected


def _change_number(value):
    if isinstance(value, list):
        items = enumerate(value)
    elif isinstance(value, dict):
        items = value.items()
    else:
        return False
    for key, item in items:
        if type(item) is int and item in (0, 1):
            value[key] = bool(item)
            return True
        if _change_number(item):
            return True
    return False


def check_rows(validate, replies, *context):
    """Also exercise the validator against a mistyped cell from this output."""
    validate(replies, *context)
    damaged = deepcopy(replies)
    if not _change_number(damaged):
        return
    assert damaged == replies and not same_json(damaged, replies)
    try:
        validate(damaged, *context)
    except AssertionError:
        return
    raise AssertionError(f'{validate.__module__} accepted a boolean in a numeric field')
