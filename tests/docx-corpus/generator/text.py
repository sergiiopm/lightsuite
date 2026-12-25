"""Fictional prose in Spanish and English, chosen by a seeded generator."""

import random

ES = [
    "La planta de Valdoria inició la producción de prueba durante la primera semana de marzo.",
    "El equipo revisó cada partida antes de aprobar el presupuesto definitivo.",
    "Según el calendario previsto, la instalación terminará a finales del trimestre.",
    "Los resultados mejoran un 12,5 % respecto al ejercicio anterior, aunque persisten diferencias entre regiones.",
    "La dirección propone mantener el ritmo de inversión y reforzar la atención al cliente.",
    "Ningún dato de este informe corresponde a personas o empresas reales.",
    "El proveedor entregará la documentación técnica en un plazo máximo de quince días hábiles.",
    "Conviene señalar que la muestra es pequeña y que las conclusiones son provisionales.",
    "Durante la reunión se acordó repartir el trabajo en tres fases independientes.",
    "La señalización del almacén se renovó para reducir los errores de preparación.",
    "Cada delegación conserva autonomía para adaptar el procedimiento a su plantilla.",
    "El consumo energético descendió en los turnos de noche gracias al nuevo sistema de regulación.",
    "Se recomienda archivar una copia firmada junto con el acta correspondiente.",
    "La encuesta recogió 1.248 respuestas válidas en cuatro municipios imaginarios.",
    "Tras comparar varias alternativas, la opción modular resultó la más equilibrada en coste y mantenimiento.",
    "El plan contempla revisiones mensuales y un informe de cierre.",
    "A juicio del comité, los riesgos identificados son asumibles siempre que se cumplan los plazos.",
    "La biblioteca de Puertoclaro cedió sus salas para las sesiones de formación.",
    "Quedan pendientes la traducción de los anexos y la validación de las cifras.",
    "Las mediciones se repitieron en condiciones de lluvia, viento y calor extremo.",
]
EN = [
    "The Northmere office opened its doors to visitors in early spring.",
    "Each request is logged, reviewed and answered within two working days.",
    "Costs fell by 8.4% over the period, although travel remained above budget.",
    "The committee agreed to postpone the decision until the survey is complete.",
    "All names, places and figures in this document are fictional.",
    "A smaller team can deliver the first stage without additional equipment.",
    "The warehouse layout was redesigned to shorten the most frequent routes.",
    "Early feedback suggests that clear instructions matter more than extra features.",
    "Suppliers will receive the revised specification before the end of the month.",
    "The pilot covered three districts and lasted eleven weeks.",
    "We recommend keeping the current process while the new one is evaluated.",
    "Maintenance windows are announced in advance and never exceed four hours.",
    "The archive holds more than 3,200 drawings, most of them in good condition.",
    "Training sessions were short, practical and open to every department.",
    "If conditions change, the schedule can be adjusted without affecting the total price.",
    "Results from the second trial were consistent with those of the first.",
    "The harbour of Eastwick handles most of the imaginary region's freight.",
    "Readers should treat these estimates as a starting point for discussion.",
    "Two alternatives were rejected because they relied on a single vendor.",
    "The final report summarises the findings and lists the remaining questions.",
]


class Prose:
    def __init__(self, language: str, seed: str) -> None:
        self.random = random.Random(seed)
        self.pool = ES if language == "es" else EN

    def sentence(self) -> str:
        return self.random.choice(self.pool)

    def paragraph(self, sentences: int = 4) -> str:
        return " ".join(self.random.sample(self.pool, sentences))
