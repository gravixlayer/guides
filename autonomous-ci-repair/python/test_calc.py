from src.calc import add, divide, clamp

def test_add():
    assert add(2, 3) == 5

def test_divide():
    assert divide(10, 2) == 5

def test_clamp_below():
    assert clamp(-5, 0, 100) == 0

def test_clamp_above():
    assert clamp(150, 0, 100) == 100

def test_clamp_within():
    assert clamp(50, 0, 100) == 50
