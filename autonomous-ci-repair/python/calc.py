def add(a, b):
    return a + b

def divide(a, b):
    return a / b

def clamp(value, low, high):
    # BUG: returns high when value is below low — inverted boundary
    if value < low:
        return high
    if value > high:
        return low
    return value
