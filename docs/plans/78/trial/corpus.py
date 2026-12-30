# Fictional roster and test phrases for board #78 trial. Expected = what code should end up with.
import json, sys
PEOPLE = {1:"Ahmed Benali",2:"Juan García",3:"Тарас Шевчук",4:"Олена Коваленко",5:"Mohamed El Idrissi",
 6:"Youssef Amrani",7:"José Martínez",8:"José Luis Fernández",9:"Андрій Мельник",10:"Сергій Мельник",
 11:"Fatima Zahra",12:"Микола Бондаренко",13:"Antonio López",14:"Rachid Ouali",15:"Ігор Ткаченко"}
JOBS = {101:"Мандарины",102:"Апельсины",103:"Обрезка оливок",104:"Полив",105:"Прополка"}
ITEMS = {201:"Секаторы",202:"Перчатки",203:"Вёдра",204:"Лестницы",205:"Ящики",206:"Опрыскиватель"}

def H(hours, people=None, job=None, everyone=False, ex=None, day="today"):
    return {"intent":"hours","hours":hours,"people":sorted(people or []),"job":job,"everyone":everyone,
            "except":sorted(ex or []),"day":day}
def G(item, people, qty=1, day="today"):
    return {"intent":"give","item":item,"qty":qty,"people":sorted(people),"day":day}
def R(item, people, qty=1):
    return {"intent":"return","item":item,"qty":qty,"people":sorted(people)}
def A(job, people, day="today"):
    return {"intent":"assign","job":job,"people":sorted(people),"day":day}
ASK = "ASK"   # the app must not act: ask again or let the person choose

C = [
 # ---------- Russian ----------
 ("ru01","ru","Всем на мандаринах по восемь часов.",[H(8,job=101,everyone=True)]),
 ("ru02","ru","Поставь всем сотрудникам по восемь часов.",[H(8,everyone=True)]),
 ("ru03","ru","Выдай Ахмеду, Хуану и Тарасу секаторы.",[G(201,[1,2,3])]),
 ("ru04","ru","Ахмеду семь часов на поливе.",[H(7,[1],job=104)]),
 ("ru05","ru","Олене и Фатиме по шесть с половиной часов.",[H(6.5,[4,11])]),
 ("ru06","ru","Всем кроме Тараса по восемь часов.",[H(8,everyone=True,ex=[3])]),
 ("ru07","ru","Вчера на апельсинах все отработали по девять часов.",[H(9,job=102,everyone=True,day="yesterday")]),
 ("ru08","ru","Мохамеду и Юсефу выдай по две пары перчаток.",[G(202,[5,6],2)]),
 ("ru09","ru","Антонио вернул лестницу.",[R(204,[13])]),
 ("ru10","ru","Поставь Рашида и Игоря на прополку.",[A(105,[14,15])]),
 ("ru11","ru","Ахмеду восемь часов, нет, семь.",[H(7,[1])]),
 ("ru12","ru","Мельнику восемь часов.",ASK),
 ("ru13","ru","Сергею Мельнику восемь часов.",[H(8,[10])]),
 ("ru14","ru","Хосе поставь шесть часов.",ASK),
 ("ru15","ru","Хосе Луису шесть часов.",[H(6,[8])]),
 ("ru16","ru","Пете восемь часов.",ASK),
 ("ru17","ru","Ну это, короче, потом разберёмся.",ASK),
 ("ru18","ru","Выдай Миколе бензопилу.",ASK),
 ("ru19","ru","Тарасу восемь часов, а Миколе пять.",[H(8,[3]),H(5,[12])]),
 ("ru20","ru","Юсефу три ведра.",[G(203,[6],3)]),
 ("ru21","ru","Всем на обрезке по семь часов, а Ахмеду девять.",[H(7,job=103,everyone=True,ex=[1]),H(9,[1])]),
 ("ru22","ru","Хуану Гарсии тридцать часов.",ASK),
 ("ru23","ru","Фатиме опрыскиватель.",[G(206,[11])]),
 ("ru24","ru","Игорю Ткаченко четыре часа на прополке.",[H(4,[15],job=105)]),
 ("ru25","ru","Андрею и Сергею по десять ящиков.",[G(205,[9,10],10)]),
 # ---------- Ukrainian ----------
 ("uk01","uk","Усім на мандаринах по вісім годин.",[H(8,job=101,everyone=True)]),
 ("uk02","uk","Постав усім по сім годин.",[H(7,everyone=True)]),
 ("uk03","uk","Видай Ахмеду, Хуану і Тарасу секатори.",[G(201,[1,2,3])]),
 ("uk04","uk","Олені шість годин на поливі.",[H(6,[4],job=104)]),
 ("uk05","uk","Мохамеду і Юсефу по вісім з половиною годин.",[H(8.5,[5,6])]),
 ("uk06","uk","Всім, крім Миколи, по вісім годин.",[H(8,everyone=True,ex=[12])]),
 ("uk07","uk","Вчора на апельсинах усі відпрацювали по дев'ять годин.",[H(9,job=102,everyone=True,day="yesterday")]),
 ("uk08","uk","Фатімі дві пари рукавичок.",[G(202,[11],2)]),
 ("uk09","uk","Антоніо повернув драбину.",[R(204,[13])]),
 ("uk10","uk","Постав Рашида та Ігоря на прополювання.",[A(105,[14,15])]),
 ("uk11","uk","Тарасу вісім годин, ні, шість.",[H(6,[3])]),
 ("uk12","uk","Мельнику вісім годин.",ASK),
 ("uk13","uk","Андрію Мельнику п'ять годин.",[H(5,[9])]),
 ("uk14","uk","Василю вісім годин.",ASK),
 ("uk15","uk","Яка завтра буде погода?",ASK),
 ("uk16","uk","Хосе Мартінесу три відра.",[G(203,[7],3)]),
 # ---------- Spanish ----------
 ("es01","es","Ocho horas a todos los de las mandarinas.",[H(8,job=101,everyone=True)]),
 ("es02","es","Pon siete horas a todos.",[H(7,everyone=True)]),
 ("es03","es","Entrega tijeras de podar a Ahmed, Juan y Taras.",[G(201,[1,2,3])]),
 ("es04","es","A Youssef, seis horas en el riego.",[H(6,[6],job=104)]),
 ("es05","es","A Fatima Zahra y a Olena, seis horas y media.",[H(6.5,[4,11])]),
 ("es06","es","Ocho horas a todos menos a Rachid.",[H(8,everyone=True,ex=[14])]),
 ("es07","es","Ayer todos los de las naranjas hicieron nueve horas.",[H(9,job=102,everyone=True,day="yesterday")]),
 ("es08","es","Dos pares de guantes para Mohamed.",[G(202,[5],2)]),
 ("es09","es","Antonio López ha devuelto la escalera.",[R(204,[13])]),
 ("es10","es","Apunta a Mykola y a Ihor para quitar las hierbas.",[A(105,[12,15])]),
 ("es11","es","A Ahmed ocho horas, no, siete.",[H(7,[1])]),
 ("es12","es","A José, seis horas.",ASK),
 ("es13","es","A José Luis, seis horas.",[H(6,[8])]),
 ("es14","es","A Pedro, ocho horas.",ASK),
 ("es15","es","Tres cubos para Taras y diez cajas para Ahmed.",[G(203,[3],3),G(205,[1],10)]),
 ("es16","es","Bueno, eso, ya lo vemos luego.",ASK),
]
CASES = [{"id":i,"lang":l,"text":t,"expected":e} for i,l,t,e in C]
if __name__ == "__main__":
    print(len(CASES), {l: sum(c["lang"]==l for c in CASES) for l in ("ru","uk","es")})
