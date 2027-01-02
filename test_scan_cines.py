"""Tests para los identificadores de butacas del scanner (df Multiplex,
payload Cinemark). Se ejecutan con `py -m unittest test_scan_cines -v`."""

import unittest
from unittest.mock import patch

import requests

from scan_cines import (
    cartelera_tiene_datos,
    get_con_reintentos,
    armar_df_atlas,
    armar_df_multiplex,
    armar_payload_cinemark,
    armar_payload_cinepolis,
    armar_payload_showcase,
    elegir_funcion_atlas,
    elegir_url_pelicula,
    extraer_cards_v2,
    extraer_codigos_atlas,
    extraer_df_booking,
    convertir_poster_a_webp,
    limpiar_json,
    nombre_poster_webp,
    fecha_df_multiplex,
    formato_cinepolis,
    formato_directo,
    normalizar_formato_showcase,
    parsear_precios_atlas_html,
    parsear_precios_cinemark_categorias,
    parsear_precios_cinemark_pagina,
    parsear_precios_cinepolis_data,
    parsear_precios_showcase,
    parsear_precios_showcase_html,
    parsear_tarifas_multiplex,
    precio_atlas_para,
    precio_cinemark_pagina,
    precio_multiplex_para,
    precio_showcase,
    fusionar_cartelera_como_fallback,
    fusionar_precios,
    completar_precios_desde_tarifario,
    preservar_cadenas_sin_datos,
    _cinepolis_graphql,
    funcion_key,
    Cine,
    Funcion,
    Pelicula,
)


class TestExtraerDfBooking(unittest.TestCase):
    def test_booking_multiplex_extrae_df(self):
        self.assertEqual(
            extraer_df_booking("https://ventas.cinemultiplex.com.ar/funcion?df=187-211-9608-20261006"),
            "187-211-9608-20261006",
        )

    def test_booking_multiplex_con_tech_extrae_df(self):
        self.assertEqual(
            extraer_df_booking("https://ventas.cinemultiplex.com.ar/funcion?df=187-178-8955-20260921-1"),
            "187-178-8955-20260921-1",
        )

    def test_booking_multiplex_sitio_nuevo_extrae_df(self):
        self.assertEqual(
            extraer_df_booking("https://multiplex.com.ar/carrito?df=182-20261215-195-224735-10"),
            "182-20261215-195-224735-10",
        )

    def test_booking_otras_cadenas_devuelve_none(self):
        self.assertIsNone(extraer_df_booking("https://www.cinemark.com.ar/cartelera/dot"))
        self.assertIsNone(
            extraer_df_booking("https://www.atlascines.com/Peliculas?codPelicula=586&codComplejo=191")
        )

    def test_booking_vacio_devuelve_none(self):
        self.assertIsNone(extraer_df_booking(""))
        self.assertIsNone(extraer_df_booking(None))


class TestArmarDfMultiplex(unittest.TestCase):
    def test_df_con_tech_code(self):
        self.assertEqual(
            armar_df_multiplex(
                complejo="182",
                pelicula_id="195",
                funcion_id="224735",
                fecha_iso="2026-12-15",
                tech_code="10",
            ),
            "182-20261215-195-224735-10",
        )

    def test_df_sin_tech_code(self):
        self.assertEqual(
            armar_df_multiplex(
                complejo="187",
                pelicula_id="211",
                funcion_id="9608",
                fecha_iso="2026-10-06",
                tech_code="",
            ),
            "187-20261006-211-9608",
        )

    def test_df_sin_ids_devuelve_none(self):
        self.assertIsNone(
            armar_df_multiplex(
                complejo="",
                pelicula_id="195",
                funcion_id="6233",
                fecha_iso="2026-10-06",
                tech_code="1",
            )
        )


class TestArmarPayloadCinemark(unittest.TestCase):
    def test_payload_completo(self):
        showtime = {"sessionId": 164063, "cinemaId": 733, "corporateId": 112892}
        payload = armar_payload_cinemark(showtime, {"id": 1})
        self.assertIn("cinemark", payload)

    def test_sin_session_id_no_hay_payload(self):
        self.assertEqual(armar_payload_cinemark({"cinemaId": 733}, {"id": 733}), {})


FUNCIONES_ATLAS = [
    {
        "horaComienzoOriginal": "16:00",
        "horaComienzoAjustada": "16:20",
        "subtitulada": False,
        "doblada": True,
        "codFuncion": 23798,
        "codTecnologia": 1,
        "codPelicula": 586,
    },
    {
        "horaComienzoOriginal": "12:00",
        "horaComienzoAjustada": "12:20",
        "subtitulada": False,
        "doblada": True,
        "codFuncion": 23818,
        "codTecnologia": 1,
        "codPelicula": 586,
    },
    {
        "horaComienzoOriginal": "12:00",
        "horaComienzoAjustada": "12:20",
        "subtitulada": True,
        "doblada": False,
        "codFuncion": 23819,
        "codTecnologia": 1,
        "codPelicula": 586,
    },
]


class TestArmarDfAtlas(unittest.TestCase):
    def test_df_atlas_completo(self):
        self.assertEqual(
            armar_df_atlas(
                cod_complejo="191",
                fecha_iso="2026-10-06",
                cod_pelicula="586",
                cod_funcion=23798,
                cod_tecnologia=1,
            ),
            "191-20261006-586-23798-1",
        )

    def test_df_atlas_sin_datos_devuelve_none(self):
        self.assertIsNone(
            armar_df_atlas(
                cod_complejo="191",
                fecha_iso="2026-10-06",
                cod_pelicula="586",
                cod_funcion=None,
                cod_tecnologia=1,
            )
        )


class TestExtraerCodigosAtlas(unittest.TestCase):
    def test_booking_atlas_extrae_complejo_y_pelicula(self):
        self.assertEqual(
            extraer_codigos_atlas("https://www.atlascines.com/Peliculas?codPelicula=586&codComplejo=191"),
            ("191", "586"),
        )

    def test_booking_otras_cadenas_devuelve_nones(self):
        self.assertEqual(
            extraer_codigos_atlas("https://ventas.cinemultiplex.com.ar/funcion?df=187-211-9608-20261006"),
            (None, None),
        )
        self.assertEqual(extraer_codigos_atlas(None), (None, None))


class TestElegirFuncionAtlas(unittest.TestCase):
    def test_matchea_por_hora_e_idioma(self):
        elegida = elegir_funcion_atlas(FUNCIONES_ATLAS, horario="16:00", formato="2D Doblada")
        self.assertIsNotNone(elegida)
        assert elegida is not None
        self.assertEqual(elegida["codFuncion"], 23798)

    def test_distingue_doblada_de_subtitulada(self):
        elegida = elegir_funcion_atlas(FUNCIONES_ATLAS, horario="12:00", formato="2D Subtitulada")
        self.assertIsNotNone(elegida)
        assert elegida is not None
        self.assertEqual(elegida["codFuncion"], 23819)

    def test_horario_inexistente_devuelve_none(self):
        self.assertIsNone(elegir_funcion_atlas(FUNCIONES_ATLAS, horario="23:00", formato="2D Doblada"))

    def test_hora_ambigua_devuelve_none(self):
        # 12:00 Doblada sin especificar tecnologia duplicada: dos iguales -> None
        dup = [dict(FUNCIONES_ATLAS[1]), dict(FUNCIONES_ATLAS[1])]
        self.assertIsNone(elegir_funcion_atlas(dup, horario="12:00", formato="2D Doblada"))

    def test_hora_unica_acepta_otro_nombre_de_tecnologia(self):
        # Atlas llama "4D 3D INFINITY VISION" a lo que cartelera.ar marca "4DX":
        # si la hora es única, iguala por hora e idioma.
        funciones = [
            {
                "horaComienzoOriginal": "14:40",
                "horaComienzoAjustada": "15:00",
                "subtitulada": False,
                "doblada": True,
                "codFuncion": 23796,
                "codTecnologia": 7,
                "codPelicula": 546,
                "tecnologiaNombre": "4D 3D INFINITY VISION",
            }
        ]
        elegida = elegir_funcion_atlas(funciones, horario="14:40", formato="4DX Doblada")
        self.assertIsNotNone(elegida)
        assert elegida is not None
        self.assertEqual(elegida["codFuncion"], 23796)


class TestElegirUrlPelicula(unittest.TestCase):
    ATLAS_BOOKING = "https://www.atlascines.com/Peliculas?codPelicula=586&codComplejo=191"
    GENERICA = "https://cartelera.ar/pelicula/vengadores-endgame"

    def test_atlas_usa_booking_url(self):
        self.assertEqual(
            elegir_url_pelicula("Atlas Cines", self.GENERICA, self.ATLAS_BOOKING),
            self.ATLAS_BOOKING,
        )

    def test_atlas_sin_booking_conserva_url(self):
        self.assertEqual(
            elegir_url_pelicula("Atlas Cines", self.GENERICA, ""),
            self.GENERICA,
        )

    def test_otras_cadenas_no_tocan_url(self):
        self.assertEqual(
            elegir_url_pelicula(
                "Multiplex",
                "https://multiplex.com.ar/peliculas/x/",
                self.ATLAS_BOOKING,
            ),
            "https://multiplex.com.ar/peliculas/x/",
        )


class TestMultiplexSitioNuevo(unittest.TestCase):
    def test_formato_directo_xtremo_e_idioma(self):
        self.assertEqual(
            formato_directo("2D Xtremo", "Español"),
            "2D Infinity Vision Doblada",
        )
        self.assertEqual(
            formato_directo("4D + 2D", "Subtitulada"),
            "4D + 2D Subtitulada",
        )

    def test_fecha_df_trasnoche_pasa_al_dia_siguiente(self):
        self.assertEqual(
            fecha_df_multiplex(
                {"horaComienzoOriginal": "00:30", "mismoDia": False},
                "2026-12-15",
            ),
            "2026-12-16",
        )
        self.assertEqual(
            fecha_df_multiplex(
                {"horaComienzoOriginal": "00:30", "mismoDia": True},
                "2026-12-15",
            ),
            "2026-12-15",
        )
        self.assertEqual(
            fecha_df_multiplex(
                {"horaComienzoOriginal": "20:10", "mismoDia": False},
                "2026-12-15",
            ),
            "2026-12-15",
        )

    def test_extraer_cards_v2_ignora_plantilla_js(self):
        html = """
        <script>html += `<div class="v2-mcard" data-cod="${r.codPelicula}">`;</script>
        <div class="v2-mcard " data-cod="195" data-overflow="0">
          <a class="v2-mcard-link" href="/peliculas/duna-parte-tres"></a>
          <img class="v2-mpbg" src="https://multiplex.com.ar/images/posters/300_195.jpg" alt="DUNA: PARTE TRES">
        </div>
        """
        cards = extraer_cards_v2(html, "https://multiplex.com.ar")
        self.assertEqual(list(cards.keys()), ["195"])
        self.assertEqual(cards["195"]["titulo"], "DUNA: PARTE TRES")
        self.assertEqual(cards["195"]["url"], "https://multiplex.com.ar/peliculas/duna-parte-tres")


class TestPayloadCinepolis(unittest.TestCase):
    def test_arma_payload_con_session_y_cine_vista(self):
        showtime = {
            "sessionId": "27730",
            "cinemaVistaId": "2011",
            "experience": None,
            "isAllocatedSeating": True,
        }
        self.assertEqual(
            armar_payload_cinepolis(showtime),
            {"cinepolis": '{"sessionId": "27730", "cinemaVistaId": "2011"}'},
        )

    def test_incluye_experience_si_existe(self):
        payload = armar_payload_cinepolis(
            {
                "sessionId": 123,
                "cinemaVistaId": 456,
                "experience": {"name": "VIP"},
                "isAllocatedSeating": True,
            }
        )["cinepolis"]
        import json as _json

        self.assertEqual(
            _json.loads(payload),
            {"sessionId": "123", "cinemaVistaId": "456", "experience": "VIP"},
        )

    def test_incluye_movie_id_y_cinema_id_para_link_de_compra(self):
        import json as _json

        payload = armar_payload_cinepolis(
            {"sessionId": 123, "cinemaVistaId": 456, "isAllocatedSeating": True},
            movie_id="avengers-doomsday",
            cinema_id="cinepolis-avellaneda-buenos-aires",
        )["cinepolis"]
        self.assertEqual(
            _json.loads(payload),
            {
                "sessionId": "123",
                "cinemaVistaId": "456",
                "movieId": "avengers-doomsday",
                "cinemaId": "cinepolis-avellaneda-buenos-aires",
            },
        )

    def test_sin_ids_o_sin_asientos_numerados_devuelve_vacio(self):
        self.assertEqual(armar_payload_cinepolis({}), {})
        self.assertEqual(
            armar_payload_cinepolis({"cinemaVistaId": "2011"}), {}
        )
        self.assertEqual(
            armar_payload_cinepolis(
                {"sessionId": "1", "cinemaVistaId": "2", "isAllocatedSeating": False}
            ),
            {},
        )


class TestPayloadShowcase(unittest.TestCase):
    def test_arma_payload_con_ids_y_fecha(self):
        self.assertEqual(
            armar_payload_showcase("6079", "11", "87490A", "442475", "2026-12-16"),
            {
                "showcase": '{"filmId": "6079", "performanceId": "442475", "cinemaId": "11", "showId": "87490A", "date": "2026-12-16"}'
            },
        )

    def test_ids_numericos_se_convierten_a_string(self):
        import json as _json

        payload = _json.loads(
            armar_payload_showcase(6079, 11, "87490A", 442475, "2026-12-16")["showcase"]
        )
        self.assertEqual(payload["filmId"], "6079")
        self.assertEqual(payload["performanceId"], "442475")
        self.assertEqual(payload["cinemaId"], "11")

    def test_sin_ids_o_fecha_invalida_devuelve_vacio(self):
        self.assertEqual(armar_payload_showcase(None, "11", "X", "1", "2026-12-16"), {})
        self.assertEqual(armar_payload_showcase("1", "11", "X", "1", "16/12/2026"), {})

    def test_normaliza_formatos_de_showcase(self):
        self.assertEqual(normalizar_formato_showcase("2D-Doblada"), "2d doblada")
        self.assertEqual(normalizar_formato_showcase("IMAX-Subtitulado"), "imax subtitulada")
        self.assertEqual(
            normalizar_formato_showcase("INFINITY VISION 3D-Doblada"),
            "infinity vision 3d doblada",
        )


class TestPreciosDirectos(unittest.TestCase):
    def test_precios_cinemark_categorias(self):
        categorias = [
            {
                "categoryId": 1,
                "title": "GENERAL",
                "tickets": [
                    {"title": "Entrada General", "buyOptions": [{"value": 2200000}]}
                ],
            },
            {
                "categoryId": 11,
                "title": "ENTRADAS ESPECIALES",
                "tickets": [
                    {"title": "Entrada Menores (2 a 12 años)", "buyOptions": [{"value": 1760000}]},
                    {"title": "Entrada Mayores de 60 años", "buyOptions": [{"value": 1760000}]},
                ],
            },
        ]
        self.assertEqual(parsear_precios_cinemark_categorias(categorias), (22000, 17600, 17600))

    def test_precios_cinepolis_data(self):
        data = {
            "tickets": [
                {
                    "tickets": [
                        {"description": "Entrada General", "priceInCents": 1840000, "isPackageTicket": False},
                        {"description": "Niño", "priceInCents": 1460000, "isPackageTicket": False},
                        {"description": "Mayor De 65 Años", "priceInCents": 1460000, "isPackageTicket": False},
                        {"description": "Combo", "priceInCents": 999, "isPackageTicket": True},
                    ]
                }
            ]
        }
        self.assertEqual(parsear_precios_cinepolis_data(data), (18400, 14600, 14600))

    def test_precios_multiplex_por_dia(self):
        html = """
        <div data-mp-panel="belgrano">
          <article class="mp-price-card" data-formats="2D">
            <div class="mp-price-card__title">2D Multiplex Belgrano</div>
            <div class="mp-price-card__row"><span>Promo Precios Bajos Jue, Sáb y Dom</span><span class="mp-price-card__value">$13.000</span></div>
            <div class="mp-price-card__row"><span>Lunes a miércoles</span><span class="mp-price-card__value">$8.000</span></div>
            <div class="mp-price-card__row"><span>Tarifa general</span><span class="mp-price-card__value">$16.000</span></div>
            <div class="mp-price-card__row"><span>Mayores de 65 / menores de 12</span><span class="mp-price-card__value">$12.000</span></div>
          </article>
        </div>
        """
        tarifas = parsear_tarifas_multiplex(html)
        tarjeta = tarifas["belgrano"][0]
        self.assertEqual(precio_multiplex_para(tarjeta, 2), (8000, 12000, 12000))  # miércoles
        self.assertEqual(precio_multiplex_para(tarjeta, 3), (13000, 12000, 12000))  # jueves
        self.assertEqual(precio_multiplex_para(tarjeta, 4), (16000, 12000, 12000))  # viernes

    def test_precios_showcase_por_dia(self):
        js = """
        let haedo = [
          { id: 0, title: "Salas 2d", type: [ { general: "General... <b>$16.000</b>", ninos: "Niños... <b>$12.000</b>", promo: "Promo... <b>$12.000</b>", matinee: "Miércoles... <b>$8.000</b>", }, ], },
        ];
        """
        tarifas = parsear_precios_showcase(js)["showcase-haedo"]
        self.assertEqual(precio_showcase(tarifas, "showcase-haedo", "2D-Doblada", "2026-12-16"), (8000, 12000, 12000))
        self.assertEqual(precio_showcase(tarifas, "showcase-haedo", "2D-Doblada", "2026-12-17"), (16000, 12000, 12000))
        self.assertEqual(precio_showcase(tarifas, "showcase-haedo", "2D-Doblada", "2026-12-14"), (12000, 12000, 12000))

    def test_precios_showcase_html_web_nueva(self):
        html = """
        <section class="seccion" id="haedo">
          <h2><a href="/cine/2/haedo">Showcase Haedo</a></h2>
          <div class="precios">
            <table><caption>2D</caption><tbody>
              <tr><th scope="row">General de jueves a domingos</th><td>$ 16.000</td></tr>
              <tr><th scope="row">Niños hasta 12 años y mayores de 60</th><td>$ 12.000</td></tr>
              <tr><th scope="row">Promoción lunes y martes</th><td>$ 12.000</td></tr>
              <tr><th scope="row">Promoción miércoles</th><td>$ 8.000</td></tr>
            </tbody></table>
            <table><caption>3D</caption><tbody>
              <tr><th scope="row">General de jueves a domingos</th><td>$ 19.000</td></tr>
              <tr><th scope="row">Promoción miércoles</th><td>$ 9.500</td></tr>
            </tbody></table>
            <table><caption>Promoción 2x1 con Más Showcase</caption><tbody>
              <tr><th scope="row">Válido todos los días</th><td>$ 13.000 por entrada</td></tr>
            </tbody></table>
          </div>
        </section>
        <section class="seccion" id="imax">
          <div class="precios">
            <table><caption>2D y 3D</caption><tbody>
              <tr><th scope="row">General</th><td>$ 26.000</td></tr>
              <tr><th scope="row">Niños hasta 12 años y mayores de 60</th><td>$ 19.000</td></tr>
            </tbody></table>
          </div>
        </section>
        """
        tarifas = parsear_precios_showcase_html(html)
        haedo = tarifas["showcase-haedo"]
        self.assertEqual(precio_showcase(haedo, "showcase-haedo", "2D-Doblada", "2026-12-16"), (8000, 12000, 12000))
        self.assertEqual(precio_showcase(haedo, "showcase-haedo", "2D-Doblada", "2026-12-17"), (16000, 12000, 12000))
        self.assertEqual(precio_showcase(haedo, "showcase-haedo", "2D-Doblada", "2026-12-14"), (12000, 12000, 12000))
        self.assertEqual(precio_showcase(haedo, "showcase-haedo", "3D-Doblada", "2026-12-17"), (19000, None, None))
        imax = tarifas["imax-showcase-norte"]
        self.assertEqual(precio_showcase(imax, "imax-showcase-norte", "2D Doblada", "2026-12-17"), (26000, 19000, 19000))

    def test_fusion_fallback_completa_precios_y_funciones(self):
        directo = Cine(cadena="Showcase", nombre="Showcase Belgrano", slug="showcase-belgrano")
        peli_directa = Pelicula(titulo="Puedes verlo todo", url="u1")
        peli_directa.funciones.append(Funcion(horario="20:00", formato="2D Subtitulada"))
        directo.peliculas.append(peli_directa)
        fallback = Cine(cadena="Showcase", nombre="Showcase Belgrano", slug="showcase-belgrano", zona="CABA", direccion="Monroe 1655")
        peli_fallback = Pelicula(titulo="You Can See Everything", url="u2", imagen="/p.jpg")
        peli_fallback.funciones.append(Funcion(horario="20:00", formato="2D Subtitulada", precio_general=15000, precio_jubilado=9000, precio_menor=9000))
        peli_fallback.funciones.append(Funcion(horario="22:00", formato="2D Subtitulada", precio_general=15000))
        fallback.peliculas.append(peli_fallback)
        fusion = fusionar_cartelera_como_fallback([directo], [fallback])
        self.assertEqual(len(fusion), 1)
        cine = fusion[0]
        self.assertEqual(cine.zona, "CABA")
        self.assertEqual(len(cine.peliculas), 1)
        self.assertEqual(cine.peliculas[0].titulo, "Puedes verlo todo")
        self.assertEqual(cine.peliculas[0].imagen, "/p.jpg")
        precios = {f.horario: (f.precio_general, f.precio_jubilado) for f in cine.peliculas[0].funciones}
        self.assertEqual(precios["20:00"], (15000, 9000))
        self.assertEqual(precios["22:00"][0], 15000)

    def test_precios_atlas_por_formato_y_dia(self):
        html = """
        <div class="precios">
          <div class="precio">
            <h3>Salas 2D</h3>
            <table>
              <tr><th>General</th><td>$20.000</td></tr>
              <tr><th>Menores, Mayores y Discap.</th><td>$16.000</td></tr>
              <tr><th>Lunes a Miércoles</th><td>$10.000</td></tr>
              <tr><th>Promo Jue a Dom</th><td>$12.000</td></tr>
            </table>
          </div>
          <div class="precio">
            <h3>Salas 4D</h3>
            <table>
              <tr><th>General</th><td>$30.000</td></tr>
              <tr><th>Menores, Mayores y Discap.</th><td>$23.000</td></tr>
            </table>
          </div>
        </div>
        """
        tarifas = parsear_precios_atlas_html(html)
        # 2026-12-16 es miércoles; 2026-12-17 es jueves.
        self.assertEqual(
            precio_atlas_para(tarifas, "2D Subtitulada", "2026-12-16"),
            (10000, 16000, 16000),
        )
        self.assertEqual(
            precio_atlas_para(tarifas, "2D Subtitulada", "2026-12-17"),
            (12000, 16000, 16000),
        )
        self.assertEqual(
            precio_atlas_para(tarifas, "4D 3D INFINITY VISION Doblada", "2026-12-17"),
            (30000, 23000, 23000),
        )

    def test_precios_cinemark_pagina_y_promos_por_dia(self):
        import json as _json

        payload = {
            "prices": {
                "cines": [
                    {
                        "slug": "caballito",
                        "prices": [
                            {
                                "currentPrices": True,
                                "effectiveFrom": "2026-12-17T00:00:00",
                                "experienceTypes": [
                                    {
                                        "title": "SALAS 2D",
                                        "prices": [
                                            {"description": "GENERAL", "price": "$ 22.000"},
                                            {"description": "MENOR (**) - NAP", "price": "$ 17.600"},
                                            {"description": "MAYORES DE 60 ANOS - NAP", "price": "$ 17.600"},
                                            {"description": "MIERCOLES", "price": "$ 11.000"},
                                        ],
                                    },
                                    {
                                        "title": "SALAS 4D (2)",
                                        "prices": [
                                            {"description": "GENERAL", "price": "$ 30.200"},
                                            {"description": "MIERCOLES", "price": "$ 15.100"},
                                        ],
                                    },
                                ],
                            }
                        ],
                    }
                ]
            }
        }
        flight = "8:" + _json.dumps(payload, ensure_ascii=False)
        html = "<script>self.__next_f.push([1," + _json.dumps(flight) + "])</script>"
        bloques = parsear_precios_cinemark_pagina(html)["cinemark-caballito"]
        self.assertEqual(
            precio_cinemark_pagina(bloques, "2D Doblada", "2026-12-17"),
            (22000, 17600, 17600),
        )
        self.assertEqual(
            precio_cinemark_pagina(bloques, "2D Doblada", "2026-12-16"),
            (11000, 17600, 17600),
        )
        self.assertEqual(
            precio_cinemark_pagina(bloques, "4D 3D IV Doblada", "2026-12-17"),
            (30200, None, None),
        )
        self.assertEqual(
            precio_cinemark_pagina(bloques, "4D 3D IV Doblada", "2026-12-16"),
            (15100, None, None),
        )

    def test_fusionar_precios_pisa_con_lo_nuevo_y_conserva_faltantes(self):
        generados = {
            "cine": {
                "cadena": "X",
                "nombre": "Cine",
                "formatos": {"2d": {"formato": "2D", "precio_general": 8000, "precio_jubilado": None, "precio_menor": None}},
            }
        }
        existentes = {
            "cines": {
                "cine": {
                    "cadena": "X",
                    "nombre": "Cine",
                    "formatos": {
                        "2d": {"formato": "2D", "precio_general": 15000, "precio_jubilado": 9000, "precio_menor": 9000},
                        "3d": {"formato": "3D", "precio_general": 19000, "precio_jubilado": 12000, "precio_menor": 12000},
                    },
                }
            }
        }
        resultado = fusionar_precios(generados, existentes)
        formatos = resultado["cines"]["cine"]["formatos"]
        self.assertEqual(formatos["2d"]["precio_general"], 8000)
        # La cadena no publica reducidas para 2D en esta corrida: no se
        # arrastran valores viejos del precios.json anterior.
        self.assertIsNone(formatos["2d"]["precio_jubilado"])
        self.assertIsNone(formatos["2d"]["precio_menor"])
        # El formato que no vino en esta corrida se conserva.
        self.assertEqual(formatos["3d"]["precio_general"], 19000)
        self.assertEqual(formatos["3d"]["precio_jubilado"], 12000)

    def test_get_con_reintentos_reintenta_503_y_devuelve_respuesta(self):
        class Respuesta:
            def __init__(self, status):
                self.status_code = status
                self.text = "ok"

            def raise_for_status(self):
                if self.status_code >= 400:
                    raise requests.HTTPError(f"HTTP {self.status_code}")

        class Sesion:
            def __init__(self):
                self.llamadas = 0

            def get(self, *args, **kwargs):
                self.llamadas += 1
                return Respuesta(503 if self.llamadas < 3 else 200)

        sesion = Sesion()
        with patch("scan_cines.time.sleep") as dormir:
            resp = get_con_reintentos(sesion, "https://cartelera.ar/api/showtimes", intentos=4)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(sesion.llamadas, 3)
        self.assertEqual([c.args[0] for c in dormir.call_args_list], [1, 2])


class TestCompletarPreciosTarifario(unittest.TestCase):
    def test_completa_precio_faltante_desde_tarifario_anterior(self):
        import json
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            path = __import__("os").path.join(tmp, "precios.json")
            with open(path, "w", encoding="utf-8") as fp:
                json.dump(
                    {
                        "cines": {
                            "atlas-caballito": {
                                "formatos": {
                                    "2d doblada": {
                                        "formato": "2D Doblada",
                                        "precio_general": 10000,
                                        "precio_jubilado": 7000,
                                        "precio_menor": 7000,
                                    }
                                }
                            }
                        }
                    },
                    fp,
                )
            cine = Cine(cadena="Atlas Cines", nombre="Atlas", slug="atlas-caballito")
            pelicula = Pelicula(titulo="Test", url="u")
            pelicula.funciones.append(Funcion(horario="20:00", formato="2D Doblada"))
            cine.peliculas.append(pelicula)
            completar_precios_desde_tarifario([cine], path)
            funcion = cine.peliculas[0].funciones[0]
            self.assertEqual((funcion.precio_general, funcion.precio_jubilado), (10000, 7000))


class TestCinepolisWreqFallback(unittest.TestCase):
    def test_usa_wreq_si_requests_falla(self):
        class Sesion:
            def post(self, *args, **kwargs):
                raise requests.HTTPError("403 Forbidden")

        with patch(
            "scan_cines._cinepolis_graphql_wreq",
            return_value={"data": {"movies": {"edges": [{"node": {"id": "1"}}]}}},
        ) as wreq:
            data = _cinepolis_graphql(Sesion(), "https://example.com", "Movies", "query", {})
        self.assertEqual(len(data["movies"]["edges"]), 1)
        wreq.assert_called_once()


class TestPreservarCadenas(unittest.TestCase):
    def test_conserva_cines_ausentes_del_json_anterior(self):
        import json
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            path = __import__("os").path.join(tmp, "fecha.json")
            previo = [
                {
                    "cadena": "Atlas Cines",
                    "nombre": "Atlas Caballito",
                    "slug": "atlas-caballito",
                    "peliculas": [
                        {
                            "titulo": "Test",
                            "url": "https://example.com",
                            "funciones": [
                                {
                                    "horario": "20:00",
                                    "formato": "2D",
                                    "df": "191-20261229-1-1-1",
                                }
                            ],
                        }
                    ],
                },
                {
                    "cadena": "Cinemark Hoyts",
                    "nombre": "Cinemark Caballito",
                    "slug": "cinemark-caballito",
                    "peliculas": [
                        {
                            "titulo": "Test",
                            "url": "https://example.com",
                            "funciones": [{"horario": "21:00", "formato": "2D"}],
                        }
                    ],
                },
            ]
            with open(path, "w", encoding="utf-8") as fp:
                json.dump(previo, fp)
            actual = [
                Cine(
                    cadena="Cinemark Hoyts",
                    nombre="Cinemark Caballito",
                    slug="cinemark-caballito",
                    peliculas=[Pelicula(titulo="Test", url="u")],
                )
            ]
            resultado = preservar_cadenas_sin_datos(actual, path)
            slugs = {c.slug for c in resultado}
            self.assertEqual(slugs, {"cinemark-caballito", "atlas-caballito"})
            atlas = next(c for c in resultado if c.slug == "atlas-caballito")
            self.assertEqual(atlas.peliculas[0].funciones[0].df, "191-20261229-1-1-1")


class TestPostersYJson(unittest.TestCase):
    def test_nombre_poster_webp(self):
        self.assertEqual(nombre_poster_webp("cinepolis-duna.jpg"), "cinepolis-duna.webp")
        self.assertEqual(nombre_poster_webp("showcase-6079.jpeg"), "showcase-6079.webp")

    def test_convertir_poster_a_webp_redimensiona(self):
        from io import BytesIO

        from PIL import Image

        buf = BytesIO()
        Image.new("RGB", (800, 1200), (20, 30, 40)).save(buf, format="JPEG")
        salida = convertir_poster_a_webp(buf.getvalue(), max_width=400)
        self.assertIsNotNone(salida)
        with Image.open(BytesIO(salida)) as img:
            self.assertEqual(img.format, "WEBP")
            self.assertEqual(img.size, (400, 600))
        self.assertIsNone(convertir_poster_a_webp(b"no es una imagen"))

    def test_limpiar_json_quita_nulos_anidados(self):
        self.assertEqual(
            limpiar_json({"a": 1, "b": None, "c": [{"d": None, "e": "x"}]}),
            {"a": 1, "c": [{"e": "x"}]},
        )

    def test_cartelera_tiene_datos_detecta_fecha_vacia(self):
        self.assertFalse(cartelera_tiene_datos([]))
        self.assertFalse(
            cartelera_tiene_datos(
                [Cine(cadena="Cinemark Hoyts", nombre="Cine", slug="cine", peliculas=[])]
            )
        )
        con_datos = Cine(
            cadena="Cinemark Hoyts",
            nombre="Cine",
            slug="cine",
            peliculas=[Pelicula(titulo="Peli", url="u")],
        )
        self.assertTrue(cartelera_tiene_datos([con_datos]))


class TestFormatoCinepolis(unittest.TestCase):
    def test_format_con_idioma_espanol(self):
        self.assertEqual(
            formato_cinepolis(
                {"format": {"name": "2D"}, "experience": None},
                "ESPAÑOL",
            ),
            "2D Doblada",
        )

    def test_format_con_experiencia_y_subtitulada(self):
        self.assertEqual(
            formato_cinepolis(
                {"format": {"name": "3D"}, "experience": {"name": "4D"}},
                "SUBTITULADA",
            ),
            "3D 4D Subtitulada",
        )


if __name__ == "__main__":
    unittest.main()
