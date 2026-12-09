import time

import pytest

from conftest import secreto
from pages.login_page import LoginPage


@pytest.mark.smoke
@pytest.mark.case("TC-01")
def test_tc01_hu000_ca1_ingresa_con_credenciales_validas(driver, base_url):
    """TC-01 [high] [HU-000][CA-1] ingresa con credenciales válidas"""
    login = LoginPage(driver, base_url).abrir().ingresar(secreto("E2E_USER"), secreto("E2E_PASSWORD"))
    assert login.en_inicio(), "debe mostrarse la página de inicio"


@pytest.mark.case("TC-02")
def test_tc02_hu000_ca2_rechaza_contrasena_incorrecta(driver, base_url):
    """TC-02 [high] [HU-000][CA-2] rechaza una contraseña incorrecta"""
    login = LoginPage(driver, base_url).abrir().intentar(secreto("E2E_USER"), f"incorrecta-{time.time_ns()}")
    assert login.error(), "debe mostrarse un mensaje de error"
    assert not login.en_inicio()
