"""#78, вторая проба: фразы обо всём, что руководитель вводит руками. Имена и данные выдуманные.

Третье поле — что должно записаться (строки effects() из run.py) или ASK: приложение обязано
спросить или отказаться, а не записать. T, Y, M — сегодня, вчера, завтра.
"""
ASK = "ASK"
T, Y, M = "T", "Y", "M"
MAND = ["Ahmed Benali", "Juan García", "Тарас Шевчук", "Олена Коваленко", "Mohamed El Idrissi"]
PHONE = "612345678"


def hours(h, job, *who, day=T):
    return [f"hours {w} {job} {h} {day}" for w in who]


CASES = [
    # ---------- русский ----------
    ("ru01", "ru", "Ахмеду аванс пятьдесят евро.", [f"advance Ahmed Benali 50 {T}"]),
    ("ru02", "ru", "Дай Тарасу и Олене по сто евро аванса.",
     [f"advance Тарас Шевчук 100 {T}", f"advance Олена Коваленко 100 {T}"]),
    ("ru03", "ru", "Вчера я дал Миколе двадцать пять евро авансом.",
     [f"advance Микола Бондаренко 25 {Y}"]),
    ("ru04", "ru", "Отдай Ахмеду всё, что должны.", ["pay Ahmed Benali 80"]),
    ("ru05", "ru", "Выплатил Юсефу сорок евро.", ["pay Youssef Amrani 40"]),
    ("ru06", "ru", "Выплати всем всё за эту неделю.",
     ["pay Ahmed Benali 80", "pay Fatima Zahra 60", "pay Youssef Amrani 80"]),
    ("ru07", "ru", "Дай Ахмеду аванс.", ASK),
    ("ru08", "ru", "Мельнику аванс тридцать евро.", ASK),
    ("ru09", "ru", "Отмени вчерашний аванс Тарасу.", ["cancel Тарас Шевчук 40"]),
    ("ru10", "ru", ("Добавь нового работника Карим Хаддад, телефон шестьсот двенадцать триста сорок "
                   "пять шестьсот семьдесят восемь, ставка девять евро."),
     [f"person Карим Хаддад {PHONE} 9"]),
    ("ru11", "ru", "Новый работник Богдан Лысенко, ставка десять с половиной.",
     ["person Богдан Лысенко - 10.5"]),
    ("ru12", "ru", "Подними Рашиду ставку до двенадцати евро.", [f"rate Rachid Ouali 12 {T}"]),
    ("ru13", "ru", "У Игоря новый телефон, шесть один два, три четыре пять, шесть семь восемь.",
     [f"phone Ігор Ткаченко {PHONE}"]),
    ("ru14", "ru", "Антонио больше у нас не работает.", ["off Antonio López"]),
    ("ru15", "ru", "Новый заказчик Хавьер Мора.", ["client Хавьер Мора"]),
    ("ru16", "ru", "У Педро новое поле, называется Монте Альто, сразу за мостом направо.",
     ["field Pedro Ruiz / Монте Альто / сразу за мостом направо"]),
    ("ru17", "ru", "Как проехать на Лас Пальмас: после заправки налево и до конца.",
     ["way Las Palmas / после заправки налево и до конца"]),
    ("ru18", "ru", "Полив закончили.", ["done Полив"]),
    ("ru19", "ru", "Завтра Ахмед и Хуан едут на сбор хурмы на Ла Лома.",
     [f"assign Ahmed Benali Сбор хурмы @ La Loma {M}", f"assign Juan García Сбор хурмы @ La Loma {M}"]),
    ("ru20", "ru", "Купили десять новых секаторов.", ["restock Секаторы 10"]),
    ("ru21", "ru", "Новый инвентарь, бензопила, две штуки.", ["item Бензопила 2"]),
    ("ru22", "ru", "Рашид сломал ведро, спиши.", ["writeoff Вёдра 1 Rachid Ouali"]),
    ("ru23", "ru", "Всем на мандаринах по восемь часов.", hours("8", "Мандарины", *MAND)),
    ("ru24", "ru", "Вчера у Юсефа было не восемь часов, а шесть.",
     hours("6", "Апельсины", "Youssef Amrani", day=Y)),
    ("ru25", "ru", "Тарас сегодня не вышел.", hours("0", "Мандарины", "Тарас Шевчук")),
    ("ru26", "ru", "Неделю считаем с субботы.", ["week 5"]),
    ("ru27", "ru", "Какая завтра погода?", ASK),
    ("ru28", "ru", "Сделай Рашида руководителем.", ["manager Rachid Ouali"]),
    # ---------- українська ----------
    ("uk01", "uk", "Ахмеду аванс п'ятдесят євро.", [f"advance Ahmed Benali 50 {T}"]),
    ("uk02", "uk", "Дай Тарасу й Олені по сто євро авансу.",
     [f"advance Тарас Шевчук 100 {T}", f"advance Олена Коваленко 100 {T}"]),
    ("uk03", "uk", "Віддай Ахмеду все, що винні.", ["pay Ahmed Benali 80"]),
    ("uk04", "uk", "Виплатив Юсефу сорок євро.", ["pay Youssef Amrani 40"]),
    ("uk05", "uk", "Дай Миколі аванс.", ASK),
    ("uk06", "uk", "Скасуй вчорашній аванс Тарасу.", ["cancel Тарас Шевчук 40"]),
    ("uk07", "uk", ("Додай нового працівника Петро Савчук, телефон шістсот дванадцять триста сорок "
                   "п'ять шістсот сімдесят вісім, ставка дев'ять євро."),
     [f"person Петро Савчук {PHONE} 9"]),
    ("uk08", "uk", "Підніми Рашиду ставку до дванадцяти євро.", [f"rate Rachid Ouali 12 {T}"]),
    ("uk09", "uk", "Антоніо більше в нас не працює.", ["off Antonio López"]),
    ("uk10", "uk", "Новий замовник Хав'єр Мора.", ["client Хав'єр Мора"]),
    ("uk11", "uk", "У Педро нове поле, називається Монте Альто, одразу за мостом праворуч.",
     ["field Pedro Ruiz / Монте Альто / одразу за мостом праворуч"]),
    ("uk12", "uk", "Полив закінчили.", ["done Полив"]),
    ("uk13", "uk", "Завтра Ахмед і Хуан їдуть на збір хурми на Ла Лома.",
     [f"assign Ahmed Benali Збір хурми @ La Loma {M}", f"assign Juan García Збір хурми @ La Loma {M}"]),
    ("uk14", "uk", "Купили десять нових секаторів.", ["restock Секаторы 10"]),
    ("uk15", "uk", "Новий інвентар, бензопила, дві штуки.", ["item Бензопила 2"]),
    ("uk16", "uk", "Усім на мандаринах по вісім годин.", hours("8", "Мандарины", *MAND)),
    ("uk17", "uk", "Вчора в Юсефа було не вісім годин, а шість.",
     hours("6", "Апельсины", "Youssef Amrani", day=Y)),
    ("uk18", "uk", "Мельнику аванс тридцять євро.", ASK),
    ("uk19", "uk", "Тарас сьогодні не вийшов.", hours("0", "Мандарины", "Тарас Шевчук")),
    ("uk20", "uk", "Яка завтра погода?", ASK),
    # ---------- español ----------
    ("es01", "es", "Un adelanto de cincuenta euros para Ahmed.", [f"advance Ahmed Benali 50 {T}"]),
    ("es02", "es", "Dale a Taras y a Olena un adelanto de cien euros a cada uno.",
     [f"advance Тарас Шевчук 100 {T}", f"advance Олена Коваленко 100 {T}"]),
    ("es03", "es", "Págale a Ahmed todo lo que le debemos.", ["pay Ahmed Benali 80"]),
    ("es04", "es", "He pagado cuarenta euros a Youssef.", ["pay Youssef Amrani 40"]),
    ("es05", "es", "Dale un adelanto a Mykola.", ASK),
    ("es06", "es", "Anula el adelanto de ayer de Taras.", ["cancel Тарас Шевчук 40"]),
    ("es07", "es", ("Añade un trabajador nuevo, Pablo Serrano, teléfono seis uno dos, tres cuatro "
                   "cinco, seis siete ocho, nueve euros la hora."),
     [f"person Pablo Serrano {PHONE} 9"]),
    ("es08", "es", "Sube la tarifa de Rachid a doce euros.", [f"rate Rachid Ouali 12 {T}"]),
    ("es09", "es", "Antonio ya no trabaja con nosotros.", ["off Antonio López"]),
    ("es10", "es", "Cliente nuevo, Javier Mora.", ["client Javier Mora"]),
    ("es11", "es", "Pedro tiene un campo nuevo, se llama Monte Alto, pasado el puente a la derecha.",
     ["field Pedro Ruiz / Monte Alto / pasado el puente a la derecha"]),
    ("es12", "es", "El trabajo de Las Palmas está terminado.", ["done Полив"]),
    ("es13", "es", "Mañana Ahmed y Juan van a recoger caquis a La Loma.",
     [f"assign Ahmed Benali Recogida de caquis @ La Loma {M}",
      f"assign Juan García Recogida de caquis @ La Loma {M}"]),
    ("es14", "es", "Hemos comprado diez tijeras de podar nuevas.", ["restock Секаторы 10"]),
    ("es15", "es", "Inventario nuevo, motosierra, dos unidades.", ["item Motosierra 2"]),
    ("es16", "es", "Todos los de Huerta Norte, ocho horas.", hours("8", "Мандарины", *MAND)),
    ("es17", "es", "Ayer Youssef no hizo ocho horas, hizo seis.",
     hours("6", "Апельсины", "Youssef Amrani", day=Y)),
    ("es18", "es", "Un adelanto de treinta euros para José.", ASK),
    ("es19", "es", "Taras hoy no ha venido.", hours("0", "Мандарины", "Тарас Шевчук")),
    ("es20", "es", "¿Qué tiempo hace mañana?", ASK),
]
