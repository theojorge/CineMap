import unittest

from validate_cartelera import (
    minutos_de_horario,
    resumen,
    validar_contra_head,
    validar_minimos,
)


def datos(cadena_slug: str, horarios: list[str]) -> list:
    return [
        {
            "slug": cadena_slug,
            "peliculas": [
                {
                    "titulo": "Peli",
                    "funciones": [{"horario": h, "formato": "2D"} for h in horarios],
                }
            ],
        }
    ]


class TestValidarContraHead(unittest.TestCase):
    def test_hoy_descuenta_funciones_ya_pasadas_de_head(self):
        previo = datos("cinemark-caballito", [f"{h:02d}:00" for h in range(10, 24)])
        # A las 20:00 el scanner solo conserva 20:00..23:00.
        actual = resumen(datos("cinemark-caballito", ["20:00", "21:00", "22:00", "23:00"]))
        errores = validar_contra_head(
            "2026-12-19", actual, previo, es_hoy=True, hora_minima=20 * 60
        )
        self.assertEqual(errores, [])

    def test_hoy_detecta_si_el_scanner_perdio_la_cadena(self):
        previo = datos("cinemark-caballito", ["20:00", "21:00", "22:00", "23:00", "23:30"])
        actual = resumen([])
        errores = validar_contra_head(
            "2026-12-19", actual, previo, es_hoy=True, hora_minima=20 * 60
        )
        self.assertTrue(any("Cinemark Hoyts" in e for e in errores))

    def test_fecha_futura_compara_contra_todo_head(self):
        previo = datos("cinemark-caballito", [f"{h:02d}:00" for h in range(10, 20)])
        actual = resumen(datos("cinemark-caballito", ["10:00", "11:00"]))
        errores = validar_contra_head(
            "2026-12-20", actual, previo, es_hoy=False, hora_minima=20 * 60
        )
        self.assertTrue(any("cayó de 10 a 2" in e for e in errores))

    def test_minutos_de_horario(self):
        self.assertEqual(minutos_de_horario("14:30"), 870)
        self.assertIsNone(minutos_de_horario("mal"))


class TestValidarMinimos(unittest.TestCase):
    def test_fecha_nueva_acepta_horarios_parciales_de_feriado(self):
        # 24/12 en la primera corrida: sólo Cinemark publicó horarios.
        cines = datos("cinemark-palermo", ["14:00", "16:00"] * 6)
        cines = [dict(c, slug=f"cinemark-{i}") for i, c in enumerate(cines * 15)]
        actual = resumen(cines)
        errores = validar_minimos(
            "2026-12-24", actual, es_hoy=False, previo_completo=False
        )
        self.assertEqual(errores, [])

    def test_fecha_nueva_vacia_falla(self):
        actual = resumen([])
        errores = validar_minimos(
            "2026-12-24", actual, es_hoy=False, previo_completo=False
        )
        self.assertTrue(any("fecha parcial" in e for e in errores))

    def test_fecha_previa_parcial_sigue_siendo_tolerante(self):
        # 24/12 ya estaba en HEAD con 15 cines por ser Nochebuena.
        cines = datos("cinemark-palermo", ["14:00", "16:00"] * 6)
        cines = [dict(c, slug=f"cinemark-{i}") for i, c in enumerate(cines * 15)]
        actual = resumen(cines)
        errores = validar_minimos(
            "2026-12-24", actual, es_hoy=False, previo_completo=False
        )
        self.assertEqual(errores, [])

    def test_fecha_existente_sigue_exigiendo_minimos_y_cadenas_clave(self):
        actual = resumen(datos("cinemark-palermo", ["14:00", "16:00"]))
        errores = validar_minimos(
            "2026-12-21", actual, es_hoy=False, previo_completo=True
        )
        self.assertTrue(any("mínimo 25" in e for e in errores))
        self.assertTrue(any("falta la cadena Multiplex" in e for e in errores))
        self.assertTrue(any("falta la cadena Showcase" in e for e in errores))

    def test_fecha_pasada_vacia_no_falla(self):
        actual = resumen([])
        errores = validar_minimos(
            "2026-12-24", actual, es_hoy=False, previo_completo=False, es_pasado=True
        )
        self.assertEqual(errores, [])

    def test_hoy_no_exige_minimos(self):
        actual = resumen([])
        errores = validar_minimos(
            "2026-12-20", actual, es_hoy=True, previo_completo=True
        )
        self.assertEqual(errores, [])


if __name__ == "__main__":
    unittest.main()
