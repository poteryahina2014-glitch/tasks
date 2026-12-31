r"""Проверки Задач: сами нажимают кнопки в невидимом браузере (Edge) и сравнивают с тем, как должно быть.
Страница — настоящий docs\index.html, а база поддельная, в памяти (из docs\test-mock.html), без входа.
Настоящая база недоступна — чужие адреса закрыты. Первая проверка запускает и автотесты test-mock.html?test,
так что панель браузера для них не нужна.

Запуск:  py -3.12 -X utf8 tests\proverki.py            (все проверки)
         py -3.12 -X utf8 tests\proverki.py --only 3   (одна)
         --docs ПАПКА — проверить копию программы, --channel chrome — в Chrome
Ответ: 0 — всё прошло, 1 — есть ошибки в программе, 2 — проверки не запустились или не уложились во время.
Образец — Purchases\tests\proverki.py.
"""
import argparse, functools, http.server, os, re, sys, threading, time, urllib.parse

sys.stdout.reconfigure(encoding="utf-8")
LIMIT = 240          # секунд на всё
WAIT = 4000          # мс на одно действие
DOCS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs")

try:
    from playwright.sync_api import sync_playwright, expect, Error as PWError
except ImportError:
    print("Нет библиотеки Playwright:  py -3.12 -m pip install -r \"1. Общее\\requirements.txt\"")
    sys.exit(2)
expect.set_options(timeout=WAIT)


def page_html(docs):
    """Настоящая страница с поддельной базой: из test-mock.html берём только заглушку Supabase (её разметка может отставать)."""
    with open(os.path.join(docs, "test-mock.html"), encoding="utf-8") as f:
        fake = re.search(r"<script>\s*// Заглушка Supabase.*?</script>", f.read(), re.S)
    with open(os.path.join(docs, "index.html"), encoding="utf-8") as f:
        html = f.read()
    html, n1 = re.subn(r"<script[^>]*supabase-js[^>]*></script>", "", html)
    html, n2 = re.subn(r'<script src="config\.js"></script>',
                       lambda m: (fake.group(0) if fake else "") + '<script>const CONFIG={url:"",key:""};</script>', html)
    if not fake or n1 != 1 or n2 != 1:
        raise RuntimeError("index.html или test-mock.html поменялись: не собрать тестовую страницу")
    return html


class App:
    """Одна чистая страница программы и действия на ней."""

    def __init__(self, browser, base, html, width=1400, height=900, path="/test"):
        self.where = "открытие"
        self.bad = []
        self.ctx = browser.new_context(viewport=dict(width=width, height=height), service_workers="block",
                                       has_touch=width < 600, is_mobile=width < 600)
        self.ctx.set_default_timeout(WAIT)
        self.ctx.route("**/*", self._net(base, html))
        p = self.p = self.ctx.new_page()
        p.on("pageerror", lambda e: self.bad.append("сбой программы: " + str(e).split("\n")[0]))
        p.on("console", lambda m: self.bad.append("ошибка в журнале: " + m.text) if m.type == "error" and "ERR_" not in m.text else None)
        p.on("dialog", lambda d: (self.bad.append("системное окно: " + d.message), d.dismiss()))
        if path != "/test":
            p.goto(base + path)
            return
        p.clock.install()
        p.goto(base + path)
        expect(p.locator("#app .task").first, "Программа не открылась").to_be_visible()
        # утреннее окно открывается само: ответить, как Юля, — всё вчерашнее «✓», потом «Сохранить»
        for _ in range(3):
            if p.evaluate("()=>$modal.dataset.kind") != "morning":
                break
            for b in p.locator("#modal [data-act=r-yes]").all():
                self.click(b)
            self.click("#modal [data-act=mo-save]")
            p.wait_for_timeout(200)
        expect(p.locator("#modal .sheet"), "Утреннее окно не закрылось").to_have_count(0)

    def _net(self, base, html):
        def go(route):
            u = route.request.url
            if u == base + "/test":
                return route.fulfill(body=html, content_type="text/html; charset=utf-8")
            if u.startswith(base) or u.startswith("data:"):
                return route.continue_()
            route.abort()  # картинки и шрифты с чужих сайтов — не нужны; в базу программа ходить не может
        return go

    def step(self, text):
        self.where = text

    def pause(self):
        """человек нажимает не чаще раза в секунду (программа глушит слишком быстрые нажатия)"""
        self.p.clock.fast_forward(1000)

    def click(self, sel, **k):
        self.pause()
        (self.p.locator(sel) if isinstance(sel, str) else sel).click(**k)

    def still(self):
        """дождаться конца движения: места и размеры мерить, когда экран встал"""
        self.p.evaluate("async()=>{for(let i=0;i<60&&document.getAnimations().some(x=>x.playState=='running'&&x.effect.getTiming().duration<1000&&x.effect.getTiming().iterations==1);i++)await new Promise(r=>requestAnimationFrame(r))}")

    def js(self, code, arg=None):
        return self.p.evaluate(code, arg)

    def tasks(self, title):
        return self.js("t=>DB.tasks.filter(x=>x.title===t)", title)

    def logs(self, tid):
        return self.js("id=>DB.task_log.filter(l=>l.task_id===id&&l.status==='done').length", tid)

    def eq(self, got, want, msg):
        val = got() if callable(got) else got
        for _ in range(20):
            if val == want or not callable(got):
                break
            self.p.wait_for_timeout(50)
            val = got()
        if val != want:
            show = [str(x).replace("\n", " ⏎ ")[:160] for x in (want, val)]
            raise AssertionError(f"{msg}: должно быть «{show[0]}», а вышло «{show[1]}»")


# ---------------- проверки ----------------
def c1(a):
    a.step("автотесты test-mock.html?test")
    a.p.wait_for_function("()=>window.TEST_RESULT", timeout=20000)
    res = a.js("()=>window.TEST_RESULT")
    bad = [r["name"] + ": " + r["info"] for r in res if not r["ok"]]
    a.bad.clear()  # автотест журнала ошибок нарочно делает сбои и ошибки в журнале — это не поломка
    if bad:
        raise AssertionError("красные автотесты — " + "; ".join(bad))
    a.eq(len(res) >= 10, True, "автотестов меньше 10")


def c2(a):
    p = a.p
    a.step("пустое название")
    a.click("[data-act=new]")
    a.click("#modal [data-act=save]")
    expect(p.locator("#modal .sheet.edit"), "Окно с пустым названием закрылось").to_be_visible()
    expect(p.locator("#toast"), "Нет сообщения про пустое название").to_have_class(re.compile(r"\bshow\b"))
    a.step("двойной Enter")
    p.locator("#f-title").fill("ПРОВЕРКА новая")
    p.locator("#f-title").press("Enter")
    p.keyboard.press("Enter")  # с клавиатуры: поле могло уже закрыться
    a.eq(lambda: len(a.tasks("ПРОВЕРКА новая")), 1, "Двойной Enter: задач с этим названием")
    expect(p.locator("#modal .sheet"), "Окно не закрылось после сохранения").to_have_count(0)
    a.step("сообщение об ошибке гаснет")
    # сразу, а не через 3 с: само оно гаснет через 3 с, и долгое ожидание не поймало бы поломку
    expect(p.locator("#toast"), "Сообщение «Напиши название» висит после сохранения").not_to_have_class(re.compile(r"\bshow\b"), timeout=500)


def c3(a):
    p = a.p
    a.step("двойной щелчок по кружку")
    rows = p.locator("#app .task:has([data-act=done])")
    ids = [rows.nth(i).locator("[data-act=done]").get_attribute("data-id") for i in range(2)]
    a.pause()
    rows.nth(0).locator("[data-act=done]").dblclick()
    a.eq(lambda: a.logs(ids[0]), 1, "Отметок у первой задачи")
    a.eq(a.logs(ids[1]), 0, "Двойной щелчок задел соседнюю задачу: её отметок")


def c4(a):
    p = a.p
    a.step("удалить задачу и вернуть")
    t = a.js("()=>{const t=S.tasks.find(x=>x.kind==='task'&&x.due_date&&!x.done_on&&!x.wake_after);return {id:t.id,title:t.title}}")
    a.js("id=>openEdit(S.tasks.find(x=>x.id===id))", t["id"])
    a.click("#modal [data-act=delete]")
    expect(p.locator("#toast"), "Нет «Задача удалена»").to_contain_text("Задача удалена")
    a.eq(p.evaluate("()=>{const r=document.querySelector('#toast').getBoundingClientRect();"
                    "return !!document.elementFromPoint(r.left+6,r.top+r.height/2).closest('#toast')}"), False, "Сообщение закрывает нажатия под собой")
    a.click("#toast [data-act=toast-undo]")
    a.p.clock.fast_forward(7000)
    a.eq(lambda: len(a.js("id=>DB.tasks.filter(x=>x.id===id)", t["id"])), 1, "После «Отменить» задача в базе")
    a.step("удалить событие")
    e = a.js("()=>S.tasks.find(x=>x.kind==='event').id")
    a.js("id=>openEdit(S.tasks.find(x=>x.id===id))", e)
    a.click("#modal [data-act=delete]")
    expect(p.locator("#toast"), "У события написано не «Событие удалено»").to_contain_text("Событие удалено")


def c5(a):
    p = a.p
    a.step("окно задачи не прыгает")
    t = a.js("()=>S.tasks.find(x=>x.kind==='task'&&x.due_date).id")
    a.js("id=>openEdit(S.tasks.find(x=>x.id===id))", t)
    box = lambda: (a.still(), p.locator("#modal .sheet").bounding_box())[1]
    first = box()
    for tab in ("repeat", "more", "main"):
        a.click(f'#modal [data-act=e-tab][data-v="{tab}"]')
        a.eq(box(), first, f"Окно поменяло размер на вкладке «{tab}»")
    a.step("окно события — «Следом» есть")
    a.click('#modal [data-act=kind][data-v="event"]')
    a.click('#modal [data-act=e-tab][data-v="more"]')
    expect(p.locator("#f-kids-box"), "Нет «Следом» у события").to_be_visible()


def c6(a):
    p = a.p
    for v in ("today", "calendar", "sections", "habits", "read"):
        a.step(f"телефон 375: «{v}»")
        r = a.js("""v=>{S.view=v;render();const h=[...document.querySelectorAll('header.top')].find(x=>x.offsetParent);
          const g=document.createRange();const h1=h.querySelector('h1');g.selectNodeContents(h1.firstChild||h1);const t=h.querySelector('.tools');
          const tr=t.getBoundingClientRect(),gr=g.getBoundingClientRect();
          return {wide:document.documentElement.scrollWidth, over: gr.right>tr.left && gr.bottom>tr.top && gr.top<tr.bottom}}""", v)
        a.eq(r["wide"] <= 375, True, f"«{v}» шире экрана ({r['wide']} px)")
        a.eq(r["over"], False, f"«{v}»: заголовок наезжает на значки")
    a.step("телефон 375: время события")
    a.js("()=>openEdit(S.tasks.find(x=>x.kind==='event'))")
    w = a.js("()=>[document.getElementById('f-start').getBoundingClientRect().width, document.getElementById('f-start').scrollWidth]")
    a.eq(w[0] >= 100, True, f"Поле времени события узкое ({w[0]:.0f} px) — обрежется")


UNDER = """v=>{S.view=v;render();window.scrollTo(0,document.documentElement.scrollHeight);
  const nav=document.querySelector('nav.bottom').getBoundingClientRect(), f=document.querySelector('.fab').getBoundingClientRect();
  return [...document.querySelectorAll(v==='calendar'?'.cal .day':'#app .task')].filter(x=>x.offsetParent).filter(x=>{
    const r=x.getBoundingClientRect(); return r.bottom>nav.top+1 || (r.right>f.left&&r.left<f.right&&r.bottom>f.top&&r.top<f.bottom)})
    .map(x=>x.dataset.d||x.innerText.trim().split('\\n')[0])}"""


def c7(a):
    """Докрутив до конца, ничего не остаётся под нижними кнопками и «+» (проверяльщик 29.11: последняя задача и клетка 29-го)."""
    a.step("длинный список")
    a.js("()=>{const s=S.tasks.find(x=>x.kind==='task'&&x.due_date);for(let i=0;i<15;i++){const t={...s,id:'long'+i,title:'Длинная '+i};S.tasks.push(t);DB.tasks.push(t)}}")
    for v in ("today", "calendar"):
        a.step(f"«{v}» докручен до конца")
        if v == "calendar":  # выбран пустой день: страница короткая, клетки последней недели внизу экрана
            a.js("()=>{S.cal.mode='month';S.day=S.month||today().slice(0,8)+'01'}")
        a.eq(a.js(UNDER, v), [], f"«{v}»: под нижними кнопками или «+» остаётся")


def c9(a):
    """Желания на телефоне 375 (проверяльщик 12.12): ничего не уходит вправо, кружки тем видны, плитки одной высоты, шапка не прыгает."""
    p = a.p
    a.step("главный экран желаний")
    a.js("()=>wishMode(true)")
    r = a.js("""()=>{const W=innerWidth,cards=[...document.querySelectorAll('.w-card')];
      return {wide:document.documentElement.scrollWidth, themes:[...document.querySelectorAll('.w-themes button')].every(b=>b.getBoundingClientRect().right<=W),
        pics:new Set(cards.map(c=>Math.round(c.querySelector('.w-pic').getBoundingClientRect().height))).size,
        out:cards.filter(c=>c.querySelector('.w-nm').getBoundingClientRect().right>c.getBoundingClientRect().right+1).length,
        h2:(h=>h.scrollHeight<=h.clientHeight+2)(document.querySelector('.w-head h2')), top:document.querySelector('.w-main .w-head').getBoundingClientRect().top}}""")
    a.eq(r["wide"] <= 375, True, f"Желания шире экрана ({r['wide']} px)")
    a.eq(r["themes"], True, "Кружки тем за краем экрана")
    # группы прокручиваются своей полосой, 🏠 ✨ остаются на месте (проверяльщик 13.12: 🏠 уезжала за край)
    home = a.js("()=>{const g=document.querySelector('.w-groups');g.scrollLeft=9999;const b=document.querySelector('.w-modes').getBoundingClientRect();return b.left>=0&&b.right<=innerWidth}")
    a.eq(home, True, "🏠 ✨ уехали за край вместе с группами")
    a.eq(r["pics"], 1, "Плитки разной высоты")
    a.eq(r["out"], 0, "Название уходит за край плитки")
    a.eq(r["h2"], True, "«Мои желания» в две строки")
    a.step("открытое желание")
    a.click('.w-card[data-id="wb"]')
    top = a.js("()=>document.querySelector('.w-main .w-head').getBoundingClientRect().top")
    a.eq(abs(top - r["top"]) <= 1, True, f"Шапка прыгнула при открытии желания ({r['top']:.0f} → {top:.0f} px)")
    a.eq(a.js("()=>document.documentElement.scrollWidth") <= 375, True, "Открытое желание шире экрана")
    a.step("шаг из одного длинного слова (проверяльщик 13.12: страница уезжала вбок)")
    a.js("async()=>{wOpenStep('0.new');document.getElementById('wi-step').value='Оченьдлинноесловобезпробелов'.repeat(3);await wishAct('wi-stsave')}")
    a.eq(a.js("()=>document.documentElement.scrollWidth") <= 375, True, "Длинное слово в шаге растянуло страницу")


def c10(a):
    """Утреннее окно можно скрыть, не отметив вчерашнее, и вернуться к нему (её решение 13.12.2026)."""
    p = a.p
    a.step("окно с вопросом про вчера")
    a.js("""()=>{const t={id:'mo1',kind:'task',title:'ПРОВЕРКА вчера',due_date:addDays(today(),-1),done_on:null,created_at:'2026-09-01T10:00:00Z',position:0};
      DB.tasks.push(t);S.tasks.push(t);S.moHid=null;renderReview()}""")
    expect(p.locator("#modal .sheet.morning"), "Утреннее окно не открылось").to_be_visible()
    a.click("#modal [data-act=r-yes] >> nth=0")
    a.click("#modal [data-act=of-hide]")
    expect(p.locator("#modal .sheet"), "«Скрыть» не убрал окно").to_have_count(0)
    expect(p.locator("#offer-chip"), "Нет кнопки вернуться к окну").to_be_visible()
    a.step("вернуться")
    a.click("#offer-chip")
    expect(p.locator("#modal .sheet.morning"), "Кнопка «☀ Утро» не вернула окно").to_be_visible()
    expect(p.locator("#modal .rv-count"), "Отметка пропала, пока окно было скрыто").to_contain_text("сделано 1")


def c11(a):
    """Быстрое меню (18.12.2026): не заходит на нижние вкладки, «В раздел ›» открывает список в пределах экрана, «Удалить» удаляет."""
    p = a.p
    a.step("быстрое меню у самой нижней точки экрана")
    t = a.js("()=>{const t=S.tasks.find(x=>x.kind==='task'&&x.due_date&&!x.done_on&&!x.wake_after);openCtx(t,innerWidth-20,innerHeight-5);return t.id}")
    a.eq(a.js("()=>{const m=$ctx.getBoundingClientRect(),n=document.querySelector('nav.bottom').getBoundingClientRect();return m.bottom<=n.top+1}"), True, "Меню заходит на нижние вкладки")
    a.eq(a.js("()=>$ctx.querySelectorAll('[data-act=cm]').length>0&&[...$ctx.querySelectorAll('[data-act=cm]')].filter(b=>b.dataset.v.startsWith('s:')&&b.offsetParent).length"), 0, "Разделы видны сразу, а не в «В раздел ›»")
    a.step("«В раздел ›»")
    a.click("#ctx [data-act=cm-secs]")
    a.eq(a.js("()=>{const r=$ctx.querySelector('.ctx-sub').getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight}"), True, "Список разделов не открылся или вылез за экран")
    a.step("«Удалить»")
    a.click("#ctx [data-act=cm-del]")
    expect(p.locator("#toast"), "Нет «Задача удалена»").to_contain_text("Задача удалена")
    a.eq(lambda: a.js("id=>S.tasks.some(x=>x.id===id)", t), False, "Задача осталась на экране")


# ---------------- без интернета (offline.js) ----------------
def net(a, off):
    """выключить или включить связь (включить — как событие «online» в браузере)"""
    a.js("off=>{NET.off=off;dispatchEvent(new Event(off?'offline':'online'))}", off)
    chip = a.p.locator("#net-chip")
    expect(chip, "Нет пометки «Нет связи»" if off else "Пометка «Нет связи» не ушла").to_have_count(1 if off else 0)


def add(a, title):
    a.click("[data-act=new]")
    a.p.locator("#f-title").fill(title)
    a.click("#modal [data-act=save]")
    expect(a.p.locator("#modal .sheet"), "Окно не закрылось").to_have_count(0)


def reopen(a, off=True, login=False):
    """закрыть и открыть приложение (вход истёк)"""
    a.js("([off,login])=>{localStorage.setItem('sb-mock-auth-token',JSON.stringify({user:{id:'u',user_metadata:{name:'Юля'}}}));NET.off=off;NET.login=login;mockKeep()}", [off, login])
    a.p.wait_for_timeout(500)
    a.p.reload()
    expect(a.p.locator("#app .task").first, "Не открылось").to_be_visible()


def seen(a, title):
    return a.js("t=>S.tasks.filter(x=>x.title===t).length", title)


def saved(a, title, n=1):
    a.eq(lambda: len(a.tasks(title)), n, f"В базе задач «{title}»")
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")


def mk(a, **t):
    """задача и в базе, и на экране (загружена при связи)"""
    a.js("""async t=>{DB.tasks.push({kind:'task',done_on:null,section_id:null,position:0,created_at:'2026-09-01T10:00:00Z',updated_at:null,repeat_from:'due',
      due_date:t.d==null?null:addDays(today(),t.d),...t.o,id:t.id,title:t.id});await load()}""", t)


def c13(a):
    a.step("новая задача без связи")
    net(a, True)
    box = a.p.locator("#app").bounding_box()
    add(a, "ОФЛАЙН новая")
    a.eq(lambda: seen(a, "ОФЛАЙН новая"), 1, "Новая задача на экране")
    a.eq(len(a.tasks("ОФЛАЙН новая")), 0, "Задача в базе до связи")
    expect(a.p.locator("#net-chip"), "Нет счёта неотправленного").to_contain_text("отправлю позже: 1")
    a.eq(a.p.locator("#app").bounding_box()["y"], box["y"], "Экран сдвинулся")
    a.click("#net-chip")
    expect(a.p.locator("#toast"), "Нажала на «Нет связи» — нет ответа").to_contain_text("Можно записывать")
    a.step("закрыть и открыть без связи с истёкшим входом")
    reopen(a)
    a.eq(a.p.locator("#email").count(), 0, "Выкинуло на экран входа")
    a.eq(seen(a, "ОФЛАЙН новая"), 1, "Задача пережила закрытие")
    a.js("()=>{$modal.innerHTML='';$modal.dataset.kind=''}")
    a.step("правка ещё не отправленной")
    a.js("()=>openEdit(S.tasks.find(x=>x.title==='ОФЛАЙН новая'))")
    a.p.locator("#f-title").fill("ОФЛАЙН правленая")
    a.click("#modal [data-act=save]")
    a.eq(lambda: seen(a, "ОФЛАЙН правленая"), 1, "Правка на экране")
    a.step("связь вернулась")
    net(a, False)
    saved(a, "ОФЛАЙН правленая")
    saved(a, "ОФЛАЙН новая", 0)
    expect(a.p.locator("#toast"), "Нет сообщения об отправке").to_contain_text("отправлено: 2")


def c14(a):
    a.step("отметить повторяющуюся и обычную")
    mk(a, id="оф-день", d=0, o=dict(repeat_unit="day", repeat_every=1, checklist=[dict(t="а", d=True)]))
    mk(a, id="оф-раз", d=0)
    mk(a, id="оф-потом", d=None, o=dict(wake_after="оф-раз"))
    net(a, True)
    a.js("async()=>{await complete(byId('оф-день'));await complete(byId('оф-раз'))}")
    a.eq(a.js("()=>[byId('оф-день').due_date===addDays(today(),1),byId('оф-день').checklist[0].d,byId('оф-раз').done_on===today(),byId('оф-потом').due_date===today()]"),
         [True, False, True, True], "На экране: срок завтра, подпункт снят, сделана, «Следом» проснулась")
    a.eq(a.logs("оф-день"), 0, "Отметок в базе до связи")
    reopen(a)
    a.eq(a.js("()=>byId('оф-день').due_date===addDays(today(),1)"), True, "Отметка пережила закрытие")
    a.step("отправка: ответ потерялся, отправляем снова")
    a.js("()=>{NET.lose=1;NET.off=false}")
    a.js("()=>OFF.sync()")
    a.eq(a.js("()=>OFF.off"), True, "Потерянный ответ — это нет связи")
    net(a, False)
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")
    a.eq([a.logs("оф-день"), a.logs("оф-раз")], [1, 1], "Отметок в базе")
    a.eq(a.js("()=>{const f=i=>DB.tasks.find(t=>t.id===i);return [f('оф-день').due_date===addDays(today(),1),f('оф-день').checklist[0].d,f('оф-раз').done_on===today(),f('оф-потом').due_date===today()]}"),
         [True, False, True, True], "В базе то же, что было на экране")
    a.step("отметить и отменить без связи")
    net(a, True)
    a.js("async()=>{await complete(byId('оф-день'));await undo(byId('оф-день'))}")
    a.eq(a.js("()=>byId('оф-день').due_date===addDays(today(),1)"), True, "Отмена на экране")
    net(a, False)
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")
    a.eq([a.logs("оф-день"), a.js("()=>DB.tasks.find(t=>t.id==='оф-день').due_date===addDays(today(),1)")], [1, True], "После отмены в базе")


def c15(a):
    a.step("ответ потерялся при сохранении со связью")
    a.js("()=>{NET.lose=1}")
    add(a, "ОФЛАЙН ответ потерян")
    a.eq(lambda: seen(a, "ОФЛАЙН ответ потерян"), 1, "Задача на экране")
    net(a, False)
    saved(a, "ОФЛАЙН ответ потерян")
    a.step("то же с отметкой")
    mk(a, id="оф-д2", d=0, o=dict(repeat_unit="day", repeat_every=1))
    a.js("async()=>{NET.lose=1;await complete(byId('оф-д2'))}")
    a.eq(a.js("()=>byId('оф-д2').due_date===addDays(today(),1)"), True, "Срок на экране")
    net(a, False)
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")
    a.eq([a.logs("оф-д2"), a.js("()=>DB.tasks.find(t=>t.id==='оф-д2').due_date===addDays(today(),1)")], [1, True], "Отметка в базе одна")
    a.step("две отправки сразу")
    net(a, True)
    add(a, "ОФЛАЙН двойная отправка")
    a.js("async()=>{NET.off=false;await Promise.all([OFF.sync(),OFF.wake(),OFF.sync()])}")
    saved(a, "ОФЛАЙН двойная отправка")


def c16(a):
    a.step("спор двух устройств")
    for i in ("сп-поля", "сп-там-новее", "сп-тут-новее", "сп-удал", "сп-удал-там"):
        mk(a, id=i, d=1)
    mk(a, id="сп-день", d=0, o=dict(repeat_unit="day", repeat_every=1))
    mk(a, id="сп-следом", d=None, o=dict(wake_after="сп-день"))
    net(a, True)
    a.js("""async()=>{const up=(id,o)=>call(sb.from('tasks').update(o).eq('id',id));
      await up('сп-поля',{title:'тут',notes:null});await up('сп-там-новее',{title:'тут'});await up('сп-тут-новее',{title:'тут'});
      await call(sb.from('tasks').delete().in('id',['сп-удал']));await up('сп-удал-там',{title:'тут'});await complete(byId('сп-день'))}""")
    a.step("за это время на ПК")
    a.js("""()=>{const f=i=>DB.tasks.find(t=>t.id===i),later=new Date(Date.now()+6e4).toISOString(),before=new Date(Date.now()-36e5).toISOString();
      Object.assign(f('сп-поля'),{notes:'с ПК',updated_at:later});Object.assign(f('сп-там-новее'),{title:'ПК',updated_at:later});
      Object.assign(f('сп-тут-новее'),{title:'ПК',updated_at:before});Object.assign(f('сп-удал'),{notes:'нужна',updated_at:later});
      DB.tasks=DB.tasks.filter(t=>t.id!=='сп-удал-там');const d=f('сп-день');
      DB.task_log.push({id:777,task_id:d.id,day:d.due_date,status:'done',done_on:today(),prev_due:d.due_date});d.due_date=addDays(today(),1);d.updated_at=later}""")
    net(a, False)
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")
    t = a.js("()=>Object.fromEntries(DB.tasks.filter(t=>t.id.startsWith('сп-')).map(t=>[t.id,t]))")
    a.eq([t["сп-поля"]["title"], t["сп-поля"]["notes"]], ["тут", "с ПК"], "Разные поля — сохранить обе правки")
    a.eq(t["сп-там-новее"]["title"], "ПК", "Новее на ПК")
    a.eq(t["сп-тут-новее"]["title"], "тут", "Новее на телефоне")
    a.eq("сп-удал" in t, True, "Правили после удаления — задача осталась")
    a.eq("сп-удал-там" in t, False, "Удалённая на ПК не вернулась")
    a.step("на телефоне «сделано», на ПК за тот же день «не сделано»")
    mk(a, id="сп-поздно", d=-1, o=dict(kind="habit", repeat_unit="day", repeat_every=1))
    # местная копия базы (offline-tasks.js) считает так же
    a.eq(a.js("""()=>{const y=addDays(today(),-1),k={id:'z',kind:'habit',repeat_unit:'day',repeat_every:1,repeat_from:'due',due_date:today(),done_on:null},
      t={tasks:[k],task_log:[{id:1,task_id:'z',day:y,status:'missed',done_on:null,prev_due:y}]};
      OFF_TASKS.rpc(t,{id:'o',name:'complete',task:'z',day:y,due:y,at:Date.now()},2);
      return [t.tasks[0].due_date===today(),t.task_log.length,t.task_log[0].status,t.task_log[0].day===y]}"""), [True, 1, "done", True], "Копия на устройстве")
    net(a, True)
    a.js("()=>call(sb.rpc('complete_task',{p_task:'сп-поздно',p_done_on:addDays(today(),-1)}))")
    a.js("()=>{const d=DB.tasks.find(t=>t.id==='сп-поздно');DB.task_log.push({id:900,task_id:d.id,day:d.due_date,status:'missed',done_on:null,prev_due:d.due_date});d.due_date=today()}")
    net(a, False)
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")
    a.eq(a.js("()=>{const l=DB.task_log.filter(x=>x.task_id==='сп-поздно');return [DB.tasks.find(t=>t.id==='сп-поздно').due_date===today(),l.length,l[0].status]}"), [True, 1, "done"], "Вчера сделано, сегодня на месте")
    a.eq([a.logs("сп-день"), a.js("()=>DB.tasks.find(t=>t.id==='сп-день').due_date===addDays(today(),1)")], [1, True], "Повторяющуюся отметили на двух устройствах — один раз")
    a.eq(t["сп-следом"]["due_date"], None, "«Следом» второй раз не будить")


def c17(a):
    a.step("чего нельзя без связи — сказать честно")
    net(a, True)
    a.pause()
    a.js("()=>call(sb.from('sections').insert({name:'x'})).catch(()=>{})")
    expect(a.p.locator("#toast"), "Нет честного «Нет связи»").to_contain_text("Нет связи")
    a.eq(a.js("()=>DB.sections.some(s=>s.name==='x')"), False, "Раздел записался")
    a.step("база отказала — задача не пропадает")
    add(a, "ОФЛАЙН отказ")
    a.eq(lambda: seen(a, "ОФЛАЙН отказ"), 1, "Задача на экране до отправки")
    a.js("()=>{const f=S.tasks.find(t=>t.title==='ОФЛАЙН отказ').id;window.REFUSE=f;NET.off=false;dispatchEvent(new Event('online'))}")
    expect(a.p.locator("#net-chip"), "Нет пометки «Не отправлено»").to_have_text("Не отправлено: 1")
    a.eq(seen(a, "ОФЛАЙН отказ"), 1, "Задача на экране")
    a.bad.clear()  # отказ базы нарочно пишется в журнал ошибок
    a.js("()=>{window.REFUSE=null}")
    a.click("#net-chip")
    saved(a, "ОФЛАЙН отказ")
    a.step("задача со связью после всего")
    add(a, "ОФЛАЙН снова онлайн")
    saved(a, "ОФЛАЙН снова онлайн")
    a.step("пометка не налезает на меню и «+»")
    net(a, True)
    r = a.js("""()=>{const b=s=>document.querySelector(s).getBoundingClientRect(),c=b('#net-chip'),n=b('nav.bottom'),f=b('.fab');
      return [c.bottom<=n.top+1,c.right<=f.left||c.bottom<=f.top||c.top>=f.bottom,c.left>=0&&c.right<=innerWidth]}""")
    a.eq(r, [True, True, True], "Пометка: над меню, мимо «+», в экране")


# ---------------- платежи и список покупок (buy.js) ----------------
def base(a, table):
    return a.js("t=>DB[t].map(x=>({...x}))", table)


def buys(a):
    return [x["name"] for x in base(a, "buys")]


def paid(a, what):
    return [[x["amount"], x["paid_on"] == a.js("()=>today()")] for x in base(a, "payments") if x["what"] == what]


def buy_tab(a):
    a.click("[data-act=pay]")
    a.click("#modal [data-act=buy-tab][data-v=buy]")
    expect(a.p.locator("#buy-n"), "Вкладка «Купить» не открылась").to_be_visible()


def buy_row(a, name):
    return a.p.locator("#modal .buy-row", has=a.p.locator(".pay-w", has_text=name))


def buy_add(a, name, cost=""):
    a.p.locator("#buy-n").fill(name)
    a.p.locator("#buy-p").fill(cost)
    a.click("#modal [data-act=buy-save]")
    expect(buy_row(a, name), "Не появилось в списке").to_have_count(1)


def sent(a):
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")


def c18(a):
    p = a.p
    a.step("вкладки, окно не прыгает")
    a.click("[data-act=pay]")
    # пока окно перерисовывается, размера нет (None) — a.eq с функцией ждёт до секунды и сверяет с тем же «было»
    rect = lambda: p.locator("#modal .sheet").bounding_box()
    tabs = lambda: p.locator("#modal .pay-kinds").bounding_box()
    expect(p.locator("#modal .pay-kinds")).to_be_visible()
    a.eq(lambda: None in (rect(), tabs()), False, "Окно не нарисовалось")
    was, wt = rect(), tabs()
    a.click("#modal [data-act=buy-tab][data-v=buy]")
    expect(p.locator("#buy-sum")).to_be_visible()
    a.eq(lambda: [rect(), tabs()], [was, wt], "Окно сдвинулось при смене вкладки")
    expect(p.locator("#buy-sum")).to_have_text(re.compile(r"Осталось: 3 · 3.390 ₴"))
    a.step("записать: пустое, без цены, с ценой, двойной Enter")
    a.click("#modal [data-act=buy-save]")
    a.eq(len(buys(a)), 3, "Пустое записалось")
    buy_add(a, "ПРОВЕРКА без цены")
    p.locator("#buy-n").fill("ПРОВЕРКА с ценой")
    p.locator("#buy-p").fill("1 200,50")
    p.locator("#buy-p").press("Enter")
    p.keyboard.press("Enter")
    expect(buy_row(a, "ПРОВЕРКА с ценой")).to_have_count(1)
    a.eq([x["price"] for x in base(a, "buys") if x["name"].startswith("ПРОВЕРКА")], [None, 1200.5], "Цены в базе")
    a.step("цена позже, прямо в строке; ✓ сразу после цифр")
    f = buy_row(a, "ПРОВЕРКА без цены").locator(".buy-price")
    f.fill("300")
    expect(p.locator("#buy-sum")).to_have_text(re.compile(r"Осталось: 5 · 4.890,50 ₴"))
    f.press("Tab")
    a.eq(lambda: [x["price"] for x in base(a, "buys") if x["name"] == "ПРОВЕРКА без цены"], [300], "Цена из строки в базе")
    f.fill("350")
    a.click(buy_row(a, "ПРОВЕРКА без цены").locator("[data-act=buy-done]"))
    a.eq(lambda: paid(a, "ПРОВЕРКА без цены"), [[350, True]], "Платёж: сумма и сегодняшняя дата")
    a.eq("ПРОВЕРКА без цены" in buys(a), False, "Осталась в списке")
    a.eq(rect, was, "Окно сдвинулось после ✓")
    a.step("«Отменить»")
    a.click("#modal [data-act=buy-undo]")
    a.eq(lambda: paid(a, "ПРОВЕРКА без цены"), [], "Платёж после отмены")
    a.eq([x["price"] for x in base(a, "buys") if x["name"] == "ПРОВЕРКА без цены"], [350], "Вернулась с ценой")
    expect(p.locator("#modal [data-act=buy-undo]")).to_have_count(0)
    a.step("✓ без цены — просит цену")
    a.click(buy_row(a, "Настольная лампа").locator("[data-act=buy-done]"))
    expect(buy_row(a, "Настольная лампа").locator(".buy-price"), "Курсор не в поле цены").to_be_focused()
    expect(p.locator("#modal .buy-msg")).to_contain_text("сколько заплатила")
    a.eq([paid(a, "Настольная лампа"), "Настольная лампа" in buys(a)], [[], True], "Без цены не записывать")
    a.step("исправить, заметка, удалить")
    a.click(buy_row(a, "Весы").locator(".pay-w"))
    a.eq(rect, was, "Окно сдвинулось при правке")
    p.locator("#buy-n").fill("Весы кухонные")
    p.locator("#buy-t").fill("до 5 кг")
    a.click("#modal [data-act=buy-save]")
    expect(buy_row(a, "Весы кухонные")).to_contain_text("до 5 кг")
    a.click(buy_row(a, "Весы кухонные").locator(".pay-w"))
    p.evaluate("()=>{window.confirm=()=>true}")
    a.click("#modal [data-act=buy-del]")
    a.eq(lambda: "Весы кухонные" in buys(a), False, "Не удалилась")
    a.step("двойной щелчок по ✓ не трогает соседнюю строку")
    n = len(buys(a))
    a.pause()
    buy_row(a, "ПРОВЕРКА с ценой").locator("[data-act=buy-done]").dblclick()
    a.eq(lambda: len(buys(a)), n - 1, "Сколько строк осталось")
    p.wait_for_timeout(200)
    a.eq(len(buys(a)), n - 1, "Ушла и соседняя")
    a.step("✓ у строки, открытой на правку, — поля вверху пустые")
    a.click(buy_row(a, "Сушилка").locator(".pay-w"))
    a.click(buy_row(a, "Сушилка").locator("[data-act=buy-done]"))
    a.eq(p.locator("#buy-n").input_value(), "", "Название осталось в поле")
    a.click("#modal [data-act=buy-undo]")
    a.step("Escape сохраняет начатую цену")
    buy_row(a, "Настольная лампа").locator(".buy-price").fill("77")
    p.keyboard.press("Escape")
    a.eq(lambda: [x["price"] for x in base(a, "buys") if x["name"] == "Настольная лампа"], [77], "Цена потерялась")
    a.step("дата платежа: нажать на дату")
    a.js("()=>{$modal.innerHTML='';$modal.dataset.kind=''}")
    a.click("[data-act=pay]")
    a.click(p.locator("#modal .pay-row", has_text="чехол").locator("[data-act=pay-date]"))
    expect(p.locator("#pay-d")).to_be_focused()
    p.locator("#pay-d").fill("2026-11-05")
    a.click("#modal [data-act=pay-save]")
    a.eq(lambda: [x["paid_on"] for x in base(a, "payments") if x["id"] == 1], ["2026-11-05"], "Дата в базе")
    expect(p.locator("#modal .pay-row", has_text="чехол")).to_contain_text("05.11.26")
    a.click(p.locator("#modal .pay-row", has_text="чехол").locator(".pay-w"))
    a.click(p.locator("#modal .pay-row", has_text="чехол").locator("[data-act=pay-done]"))
    a.eq(p.locator("#pay-w").input_value(), "", "«Внесла» у платежа на правке: текст остался в поле")
    a.step("общая загрузка не сбивает ввод")
    p.locator("#pay-w").fill("набираю")
    a.js("()=>load()")
    a.eq(p.locator("#pay-w").input_value(), "набираю", "Набранное пропало")
    expect(p.locator("#pay-w")).to_be_focused()


def c19(a):
    a.step("телефон: всё помещается, кнопки не меньше 40")
    buy_tab(a)
    look = """()=>{const w=document.querySelector('#modal .sheet').getBoundingClientRect(),out=[];
      for(const e of document.querySelectorAll('#modal .sheet *')){const r=e.getBoundingClientRect();if(r.width&&(r.right>w.right+1||r.left<w.left-1))out.push(e.className||e.tagName)}
      for(const e of document.querySelectorAll('#modal .sheet button')){const r=e.getBoundingClientRect();if(r.height<32||r.width<40)out.push('мелко '+e.dataset.act)}
      return [out,document.documentElement.scrollWidth<=innerWidth]}"""
    a.eq(a.js(look), [[], True], "Вкладка «Купить»")
    a.click(buy_row(a, "Сушилка").locator(".pay-w"))
    a.eq(a.js(look), [[], True], "Правка")
    a.click("#modal [data-act=buy-cancel]")
    a.click(buy_row(a, "Сушилка").locator("[data-act=buy-done]"))
    expect(a.p.locator("#modal [data-act=buy-undo]")).to_be_visible()
    a.eq(a.js(look), [[], True], "Сообщение после ✓")
    a.click("#modal [data-act=buy-tab][data-v='']")
    expect(a.p.locator("#modal .pay-row", has_text="Сушилка")).to_have_count(1)
    a.eq(a.js(look), [[], True], "Вкладка «Платежи»")


def c20(a):
    a.step("без связи: записать, вписать цену, купить, платёж")
    net(a, True)
    buy_tab(a)
    buy_add(a, "ОФЛАЙН чайник")
    buy_add(a, "ОФЛАЙН шторка", "200")
    buy_row(a, "ОФЛАЙН чайник").locator(".buy-price").fill("900")
    a.click(buy_row(a, "ОФЛАЙН чайник").locator("[data-act=buy-done]"))
    expect(buy_row(a, "ОФЛАЙН чайник")).to_have_count(0)
    a.click("#modal [data-act=buy-tab][data-v='']")
    expect(a.p.locator("#modal .pay-row", has_text="ОФЛАЙН чайник")).to_contain_text("900")
    a.p.locator("#pay-a").fill("55")
    a.p.locator("#pay-w").fill("ОФЛАЙН платёж")
    a.click("#modal [data-act=pay-save]")
    expect(a.p.locator("#modal .pay-row", has_text="ОФЛАЙН платёж")).to_have_count(1)
    a.eq([paid(a, "ОФЛАЙН чайник"), len(buys(a))], [[], 3], "До связи в базе ничего")
    a.step("закрыть и открыть без связи")
    a.eq(lambda: a.js("()=>OFF.count()"), 5, "Записей ждёт отправки")
    reopen(a)
    a.js("()=>{$modal.innerHTML='';$modal.dataset.kind=''}")
    buy_tab(a)
    expect(buy_row(a, "ОФЛАЙН шторка")).to_have_count(1)
    expect(buy_row(a, "ОФЛАЙН чайник")).to_have_count(0)
    a.step("поменять дату платежа, который ещё не отправлен")
    a.click("#modal [data-act=buy-tab][data-v='']")
    a.click(a.p.locator("#modal .pay-row", has_text="ОФЛАЙН чайник").locator("[data-act=pay-date]"))
    a.p.locator("#pay-d").fill("2026-12-01")
    a.click("#modal [data-act=pay-save]")
    expect(a.p.locator("#modal .pay-row", has_text="ОФЛАЙН чайник")).to_contain_text("01.12.26")
    a.step("связь вернулась")
    net(a, False)
    sent(a)
    a.eq([[x["amount"], x["paid_on"]] for x in base(a, "payments") if x["what"] == "ОФЛАЙН чайник"], [[900, "2026-12-01"]], "Платёж один, с новой датой")
    a.eq([paid(a, "ОФЛАЙН платёж"), "ОФЛАЙН чайник" in buys(a), buys(a).count("ОФЛАЙН шторка")], [[[55, True]], False, 1], "В базе после связи")
    a.step("купить и отменить без связи")
    net(a, True)
    a.click("#modal [data-act=buy-tab][data-v=buy]")
    a.click(buy_row(a, "ОФЛАЙН шторка").locator("[data-act=buy-done]"))
    a.click("#modal [data-act=buy-undo]")
    expect(buy_row(a, "ОФЛАЙН шторка")).to_have_count(1)
    net(a, False)
    sent(a)
    a.eq([paid(a, "ОФЛАЙН шторка"), buys(a).count("ОФЛАЙН шторка")], [[], 1], "После отмены в базе")


def lost(a):
    """ответ потерялся (пометка появилась) — и связь вернулась"""
    expect(a.p.locator("#net-chip"), "Потерянный ответ не замечен").to_have_count(1)
    net(a, False)
    sent(a)


def c21(a):
    a.step("ответ потерялся на ✓ со связью — платёж один")
    buy_tab(a)
    a.js("()=>{NET.lose=1}")
    a.click(buy_row(a, "Весы").locator("[data-act=buy-done]"))
    expect(buy_row(a, "Весы")).to_have_count(0)
    lost(a)
    a.eq([paid(a, "Весы"), "Весы" in buys(a)], [[[890, True]], False], "Платёж один, строки нет")
    a.step("ответ потерялся на «Отменить»")
    a.js("()=>{NET.lose=1}")
    a.click("#modal [data-act=buy-undo]")
    lost(a)
    a.eq([paid(a, "Весы"), buys(a).count("Весы")], [[], 1], "Платежа нет, строка одна")
    a.step("ответ потерялся на новом платеже и новой покупке")
    a.js("()=>{NET.lose=1}")
    buy_add(a, "ПОТЕРЯ покупка")
    lost(a)
    a.click("#modal [data-act=buy-tab][data-v='']")
    a.js("()=>{NET.lose=1}")
    a.p.locator("#pay-w").fill("ПОТЕРЯ платёж")
    a.click("#modal [data-act=pay-save]")
    lost(a)
    a.eq([buys(a).count("ПОТЕРЯ покупка"), len(paid(a, "ПОТЕРЯ платёж"))], [1, 1], "По одному разу")
    expect(a.p.locator("#modal .pay-row", has_text="ПОТЕРЯ платёж")).to_have_count(1)
    a.step("два устройства: купила здесь без связи, а на ПК уже куплена")
    a.click("#modal [data-act=buy-tab][data-v=buy]")
    net(a, True)
    a.click(buy_row(a, "Весы").locator("[data-act=buy-done]"))
    a.js("()=>{DB.buys=DB.buys.filter(x=>x.name!=='Весы');DB.payments.push({id:5,paid_on:today(),amount:880,what:'Весы',done_on:null,created_at:new Date().toISOString(),updated_at:null})}")
    net(a, False)
    sent(a)
    a.eq(paid(a, "Весы"), [[880, True]], "Платёж один — тот, что записан первым")
    a.eq(lambda: a.js("()=>S.pay.list.filter(x=>x.what==='Весы').length"), 1, "И на экране один")
    a.step("то же со связью: список на экране устарел")
    a.js("()=>{DB.buys=DB.buys.filter(x=>x.name!=='Настольная лампа')}")
    buy_row(a, "Настольная лампа").locator(".buy-price").fill("10")
    a.click(buy_row(a, "Настольная лампа").locator("[data-act=buy-done]"))
    expect(a.p.locator("#modal .buy-msg")).to_contain_text("на другом устройстве")
    a.eq(paid(a, "Настольная лампа"), [], "Лишнего платежа нет")
    a.step("база отказала на ✓ — строка на месте, платежа нет")
    a.js("()=>{window.REFUSE='by2'}")
    a.click(buy_row(a, "Сушилка").locator("[data-act=buy-done]"))
    expect(a.p.locator("#toast")).to_contain_text("Ошибка")
    expect(buy_row(a, "Сушилка"), "Строка пропала").to_have_count(1)
    expect(a.p.locator("#modal [data-act=buy-undo]")).to_have_count(0)
    a.eq(a.js("()=>S.pay.list.some(x=>x.what.startsWith('Сушилка'))"), False, "Платёж на экране")
    a.bad.clear()  # отказ базы нарочно пишется в журнал ошибок


def board(a, bid):
    return a.js("id=>{const o=DB.wish_board.find(x=>x.id===id);return o&&{...o,pic:o.pic&&o.pic.slice(0,16)}}", bid)


def open_board(a, wish="wb"):
    a.js("()=>wishMode(true)")
    a.click(f".w-card[data-id={wish}], .w-card [data-id={wish}]")
    at = "()=>document.querySelector('.w-tabs').getBoundingClientRect().top+scrollY"
    top = a.js(at)
    a.click(".w-tabs [data-v=bd]")
    a.eq(round(a.js(at) - top), 0, "Вкладки прыгнули при открытии доски")


def drag(a, sel, dx, dy, at=None):
    a.p.locator(sel).scroll_into_view_if_needed()
    b = a.p.locator(sel).bounding_box()
    x, y = (b["x"] + b["width"] / 2, b["y"] + b["height"] / 2) if not at else (b["x"] + at[0], b["y"] + at[1])
    a.pause()
    a.p.mouse.move(x, y); a.p.mouse.down(); a.p.mouse.move(x + dx / 2, y + dy / 2); a.p.mouse.move(x + dx, y + dy); a.p.mouse.up()


PNG = """async([w,h])=>{const c=Object.assign(document.createElement('canvas'),{width:w,height:h}),g=c.getContext('2d');g.fillStyle='#c33';g.beginPath();g.arc(w/2,h/2,Math.min(w,h)/3,0,7);g.fill();
  return c.toDataURL('image/png').split(',')[1]}"""
# прозрачность угла: 0 — прозрачный, 255 — залит
CORNER = """async id=>{const i=new Image();i.src=DB.wish_board.find(x=>x.id===id).pic;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const g=c.getContext('2d');g.drawImage(i,0,0);
  return [g.getImageData(1,1,1,1).data[3],i.width<=900&&i.height<=900,Math.round(i.width/i.height*10)]}"""


def c22(a):
    """Доска желания на ПК: тянуть, размер, писать, добавить, убрать и вернуть, без связи."""
    import base64
    p = a.p
    a.step("открыть доску")
    open_board(a)
    expect(p.locator("#wb .wb-it")).to_have_count(4)
    expect(p.locator("#wb img:not([hidden])"), "Картинки не показались").to_have_count(2)
    k = a.js("()=>document.getElementById('wb').clientWidth/1200")
    a.step("тянуть картинку: место и «поверх» сохранились")
    drag(a, "[data-b=b1]", 100 * k, 60 * k)
    a.eq(lambda: [board(a, "b1")[x] for x in "xyz"], [140, 100, 5], "Место в базе")
    a.eq(p.locator("#wb .wb-it").last.get_attribute("data-b"), "b1", "Нажатая вещь поверх")
    a.step("размер — кружок, картинка держит пропорции")
    drag(a, "[data-b=b1] .wb-rs", -190 * k, 0)
    a.eq(lambda: [board(a, "b1")[x] for x in "wh"], [190, 143], "Размер в базе")
    a.step("нельзя утащить за край совсем")
    drag(a, "[data-b=b2]", 3000, 3000, at=(4, 4))
    a.eq(lambda: [board(a, "b2")[x] for x in "xy"], [1160, 660], "Место у края")
    drag(a, "[data-b=b2]", -600 * k, -400 * k, at=(10, 10))
    a.eq(lambda: board(a, "b2")["x"], 560, "Вернули от края")
    a.step("писать на записке; ежеминутное обновление не сбивает")
    a.click("[data-b=b4]")
    expect(p.locator("[data-b=b4] textarea")).to_be_focused()
    p.keyboard.type(" <b>и ещё</b>")
    a.js("()=>load()")
    expect(p.locator("[data-b=b4] textarea"), "Обновление сбило набор").to_be_focused()
    p.keyboard.type("!")
    a.pause()
    a.eq(lambda: board(a, "b4")["t"].endswith("видео <b>и ещё</b>!"), True, "Текст в базе")
    h = board(a, "b4")["h"]
    p.keyboard.type("\nстрока" * 8)
    a.pause()
    a.eq(lambda: board(a, "b4")["h"] > h, True, "Записка выросла под текст")
    p.keyboard.press("Escape")
    expect(p.locator("#wb textarea")).to_have_count(0)
    a.eq(a.js("()=>document.querySelector('[data-b=b4] .tx').textContent.includes('<b>и ещё</b>!')"), True, "Текст показан как набран")
    a.eq(a.js("()=>{const t=document.querySelector('[data-b=b4] .tx');return t.scrollHeight<=t.clientHeight+2}"), True, "Текст виден целиком")
    a.step("новая записка — сразу можно писать")
    a.click(".wb-tools [data-v=note]")
    expect(p.locator("#wb .sel textarea")).to_be_focused()
    p.keyboard.type("НОВАЯ")
    a.click(".w-tabs [data-v=st]")  # ушла с доски сразу после набора
    a.eq(lambda: a.js("()=>DB.wish_board.filter(x=>x.t==='НОВАЯ').map(x=>x.wish_id+x.c).join()"), "wb3", "Новая записка в базе, третий цвет")
    a.click(".w-tabs [data-v=bd]")
    expect(p.locator("#wb .wb-it")).to_have_count(5)
    a.step("наклейка остаётся прозрачной, картинка — в рамке")
    for kind, want in (("stk", 0), ("pic", 255)):
        with p.expect_file_chooser() as fc:
            a.click(f".wb-tools [data-v={kind}]")
        fc.value.set_files(dict(name="a.png", mimeType="image/png", buffer=base64.b64decode(a.js(PNG, [2000, 1000]))))
        a.eq(lambda: a.js("k=>DB.wish_board.filter(x=>x.kind===k).length", kind), 2, f"Файл в базе ({kind})")
        bid = a.js("k=>DB.wish_board.filter(x=>x.kind===k).at(-1).id", kind)
        a.eq(a.js(CORNER, bid), [want, True, 20], f"Угол, размер и пропорции ({kind})")
        expect(p.locator(f"#wb img[data-wb='{bid}']")).to_be_visible()
    a.step("убрать и «Отменить»")
    a.click("[data-b=b3]", position=dict(x=20, y=60))
    a.click("[data-b=b3] .wb-x")
    expect(p.locator("[data-b=b3]")).to_have_count(0)
    p.clock.fast_forward(5000)  # «Отменить» на доске — 6 секунд
    expect(p.locator("#toast [data-act=toast-undo]")).to_be_visible()
    a.eq(board(a, "b3") is not None, True, "Пока видно «Отменить», в базе вещь есть")
    p.locator("#toast [data-act=toast-undo]").click()
    expect(p.locator("[data-b=b3]")).to_have_count(1)
    p.clock.fast_forward(7000)
    a.eq(board(a, "b3") is not None, True, "Отменённое осталось в базе")
    a.click("[data-b=b3]", position=dict(x=20, y=60))
    a.click("[data-b=b3] .wb-x")
    p.clock.fast_forward(7000)
    a.eq(lambda: board(a, "b3"), None, "Убранное ушло из базы")
    a.step("связь пропала посреди правки: честный значок, потом само дошло")
    a.js("()=>{NET.off=true}")
    drag(a, "[data-b=b1]", 50 * k, 0)
    expect(p.locator("#wb .wb-chip")).to_contain_text("Не сохранено")
    expect(p.locator("#toast")).to_contain_text("Нет связи")
    a.eq(board(a, "b1")["x"], 140, "В базе прежнее")
    a.js("()=>{NET.off=false}")
    a.click("#wb .wb-chip")
    a.eq(lambda: board(a, "b1")["x"], 190, "Дошло после повтора")
    expect(p.locator("#wb .wb-chip")).to_have_count(0)
    a.step("ответ потерялся на новой записке — она одна")
    n = a.js("()=>DB.wish_board.length")
    a.js("()=>{NET.lose=1}")
    a.click(".wb-tools [data-v=note]")
    expect(p.locator("#wb .wb-chip")).to_have_count(1)
    a.click("#wb .wb-chip")
    expect(p.locator("#wb .wb-chip")).to_have_count(0)
    a.eq(a.js("()=>DB.wish_board.length"), n + 1, "Записка одна")
    a.step("другое желание — своя пустая доска; постоянное — тоже с доской")
    a.click("[data-act=wi-back]")
    a.click(".w-card[data-id=wt], .w-card [data-id=wt]")
    a.click(".w-tabs [data-v=bd]")
    expect(p.locator("#wb")).to_have_count(1)
    expect(p.locator("#wb .wb-it, #wb .wb-msg")).to_have_count(0)


def c23(a):
    """Доска на телефоне: только смотреть, раскладка та же, нажатие — крупно; без связи — из кэша."""
    p = a.p
    a.step("доска на телефоне")
    open_board(a)
    expect(p.locator("#wb .wb-it")).to_have_count(4)
    a.eq(a.js("()=>document.documentElement.scrollWidth") <= 375, True, "Доска шире экрана")
    expect(p.locator(".wb-tools")).to_be_hidden()
    r = a.js("()=>{const b=document.getElementById('wb').getBoundingClientRect(),i=document.querySelector('[data-b=b3]').getBoundingClientRect();return [Math.round((i.left-b.left)/b.width*1200),Math.round(i.width/b.width*1200),Math.round(b.width/b.height*100)]}")
    a.eq(r, [790, 330, 171], "Раскладка как на ПК")
    a.step("пальцем ничего не сдвинуть, нажатие — крупно")
    was = a.js("()=>JSON.stringify(DB.wish_board)")
    a.pause()
    p.locator("[data-b=b2]").tap()
    expect(p.locator("#modal .wb-big .tx")).to_contain_text("Играть за мага")
    a.eq(p.locator("#modal textarea").count(), 0, "Поле ввода на телефоне")
    a.click("#modal .wb-x")
    expect(p.locator("#modal .wb-big")).to_have_count(0)
    a.pause()
    p.locator("[data-b=b1]").tap()
    a.eq(a.js("()=>{const r=document.querySelector('#modal .wb-big img').getBoundingClientRect();return r.width>250&&r.right<=375}"), True, "Картинка крупно и в экране")
    a.click("#modal .wb-x")
    a.eq(a.js("()=>JSON.stringify(DB.wish_board)"), was, "Доска не поменялась")
    a.step("без связи — доска из памяти устройства")
    a.js("()=>{NET.off=true;WB.rows.clear();WB.pics.clear();}")
    a.js("()=>load().catch(()=>{})")
    a.click(".w-tabs [data-v=st]")
    a.click(".w-tabs [data-v=bd]")
    expect(p.locator("#wb .wb-it")).to_have_count(4)
    expect(p.locator("#wb img:not([hidden])")).to_have_count(2)
    a.step("доску ещё не открывали, а связи нет")
    a.click("[data-act=wi-back]")
    a.click(".w-card[data-id=wl], .w-card [data-id=wl]")
    a.click(".w-tabs [data-v=bd]")
    expect(p.locator("#wb .wb-msg")).to_contain_text("Нет связи")
    # связь вернулась и сразу «↻»: проверяет связь само, не ждёт общей проверки раз в 20 с; доска может загрузиться и раньше нажатия
    a.js("()=>{NET.off=false;document.querySelector('#wb .wb-msg')?.click()}")
    expect(p.locator("#wb .wb-msg"), "«↻» не проверил связь").to_have_count(0, timeout=1500)
    a.eq(lambda: a.js("()=>WB.rows.has('wl')"), True, "Доска загрузилась")
    a.step("«↻» во время неудачной попытки не теряется")
    a.js("()=>{WB.rows.delete('wl');NET.off=true;wbLoad();setTimeout(()=>{NET.off=false},0);wbLoad()}")
    a.eq(lambda: a.js("()=>WB.rows.has('wl')&&!document.querySelector('#wb .wb-msg')"), True, "Доска загрузилась со второй попытки")


def c24(a):
    """Находки проверяльщика 23.12: окно задачи читается, новые записки не кучей, двойной щелчок, ✕ у края, вкладка нового желания."""
    p = a.p
    a.step("окно задачи из «Тимофея» читается во всех темах")
    for th in ("sage", "blue", "night"):
        a.js("t=>{S.user.user_metadata.wish_theme=t;wishMode(true);WISH.open='wt';WISH.tab='st';render()}", th)
        a.click(".w-trow >> nth=0")
        a.eq(a.js("""()=>{const l=e=>{const m=getComputedStyle(e)[e.q].match(/[\\d.]+/g).slice(0,3).map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4);return m[0]*.2126+m[1]*.7152+m[2]*.0722};
          const s=document.querySelector('#modal .sheet'),b=(s.q='backgroundColor',l(s));return [s,s.querySelector('#f-title')].every(e=>{e.q='color';const c=l(e);return (Math.max(b,c)+.05)/(Math.min(b,c)+.05)>4.5})}"""), True, f"Текст окна читается ({th})")
        a.click("#modal [data-act=close] >> nth=0")
    a.step("две новые записки не накрывают друг друга; двойной щелчок — одна")
    a.js("()=>{WISH.open=null;render()}")
    open_board(a)
    a.click(".wb-tools [data-v=note]")
    a.pause()
    p.locator(".wb-tools [data-v=note]").dblclick()
    p.wait_for_timeout(200)
    r = a.js("()=>DB.wish_board.filter(o=>o.wish_id==='wb')")
    a.eq(len(r), 6, "Вещей на доске")
    n = r[-2:]
    hit = [o["id"] for o in r for m in n if o["id"] != m["id"] and o["x"] < m["x"] + m["w"] and m["x"] < o["x"] + o["w"] and o["y"] < m["y"] + m["h"] and m["y"] < o["y"] + o["h"]]
    a.eq(hit, [], "Новые записки легли на другие вещи")
    a.step("✕ у вещи за правым верхним углом — на доске")
    k = a.js("()=>document.getElementById('wb').clientWidth/1200")
    drag(a, "[data-b=b2]", 600 * k, -90 * k)
    a.eq(a.js("()=>{const x=document.querySelector('.wb-x').getBoundingClientRect(),b=document.getElementById('wb').getBoundingClientRect();return x.right<=b.right+13&&x.top>=b.top-13}"), True, "✕ виден")
    a.click("[data-b=b2] .wb-x")
    expect(p.locator("[data-b=b2]")).to_have_count(0)
    a.step("новое желание открывается на этапах")
    a.click("[data-act=wi-back]")
    a.click("[data-act=wi-new] >> nth=0")
    p.locator("#wi-title").fill("ПРОВЕРКА желание")
    a.click("#modal [data-act=wi-save]")
    expect(p.locator(".w-tabs [data-v=st].on")).to_have_count(1)


def c25(a):
    """Телефон: полоса групп не отпрыгивает в начало, выбранная группа видна."""
    a.js("()=>wishMode(true)")
    a.click(".w-groups [data-v=none]")
    a.eq(a.js("()=>{const g=document.querySelector('.w-groups').getBoundingClientRect(),o=document.querySelector('.w-groups .on').getBoundingClientRect();return o.left>=g.left-1&&o.right<=g.right+1}"), True, "Выбранная группа на виду")
    a.js("()=>load()")
    a.eq(a.js("()=>document.querySelector('.w-groups').scrollLeft>0"), True, "После обновления полоса на месте")


def help_btn(a):
    """«?» в режиме желаний: виден, ничего не двигает, открывает справку на «Желаниях»."""
    p = a.p
    a.js("()=>{WISH.open=null;wishMode(true)}")
    r = a.js("()=>{const q=document.querySelector('.w-help').getBoundingClientRect(),m=document.querySelector('.w-modes').getBoundingClientRect();return [q.left>=m.right,q.right<=innerWidth,Math.abs(q.top+q.height/2-m.top-m.height/2)<2,document.documentElement.scrollWidth<=innerWidth]}")
    a.eq(r, [True] * 4, "«?» рядом с 🏠 ✨ и на экране")
    at = "()=>JSON.stringify([...document.querySelectorAll('.w-help,.w-modes,.w-groups,.w-main .w-head')].map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width]}))"
    a.still()
    was = a.js(at)
    a.click(".w-help")
    expect(p.locator("#modal .help-nav .on")).to_contain_text("Желания")
    a.click("#modal [data-act=close]")
    expect(p.locator("#modal .sheet")).to_have_count(0)
    a.eq(a.js(at), was, "Экран сдвинулся после справки")


def c26(a):
    """Мелочи 23.12 на ПК: пустая доска, Delete, пустая записка, «Отменить» у 🏆, «?», «Название» первым."""
    p = a.p
    a.step("«?»")
    help_btn(a)
    a.step("новое желание — сразу «Название», изменить — как было")
    a.click("[data-act=wi-new]")
    expect(p.locator("#wi-title")).to_be_focused()
    a.click("#modal [data-act=close]")
    a.step("подсказка на пустой доске; вещь положили — ушла")
    open_board(a, "wl")
    expect(p.locator("#wb .wb-hint")).to_contain_text("Положи записку")
    n = a.js("()=>DB.wish_board.length")
    a.click(".wb-tools [data-v=note]")
    expect(p.locator("#wb .wb-hint")).to_have_count(0)
    a.step("пустая новая записка после Esc исчезает и из базы")
    a.eq(lambda: a.js("()=>DB.wish_board.length"), n + 1, "Записка в базе")
    p.keyboard.press("Escape")
    expect(p.locator("#wb .wb-it")).to_have_count(0)
    expect(p.locator("#wb .wb-hint")).to_have_count(1)
    a.eq(lambda: a.js("()=>DB.wish_board.length"), n, "Пустая записка ушла из базы")
    a.step("Esc раньше, чем записка дошла до базы, — в базе её тоже нет")
    a.click(".wb-tools [data-v=note]")
    p.keyboard.press("Escape")
    p.wait_for_timeout(400)
    a.eq(lambda: a.js("()=>[DB.wish_board.length,WB.gone.size,WB.dirty.size].join()"), f"{n},0,0", "Пустая записка не осталась")
    a.step("записка с текстом после Esc остаётся")
    a.click(".wb-tools [data-v=note]")
    p.keyboard.type("аб")
    p.keyboard.press("Escape")
    p.wait_for_timeout(300)
    expect(p.locator("#wb .wb-it")).to_have_count(1)
    a.step("Delete во время набора стирает букву, а не записку")
    a.click("#wb .wb-it")
    p.keyboard.press("Home")
    p.keyboard.press("Delete")
    expect(p.locator("#wb textarea")).to_have_value("б")
    p.keyboard.press("Escape")
    p.keyboard.press("Delete")
    expect(p.locator("#wb .wb-it"), "Delete без выбранной вещи").to_have_count(1)
    a.step("Delete убирает выбранную, «Отменить» возвращает, потом — из базы")
    a.click("[data-act=wi-back]")
    a.click(".w-card[data-id=wb]")
    a.click(".w-tabs [data-v=bd]")
    was = board(a, "b1")
    a.click("[data-b=b1]")
    p.keyboard.press("Delete")
    expect(p.locator("[data-b=b1]")).to_have_count(0)
    p.locator("#toast [data-act=toast-undo]").click()
    expect(p.locator("[data-b=b1]")).to_have_count(1)
    p.clock.fast_forward(7000)
    a.eq(lambda: {**board(a, "b1"), "z": 0}, {**was, "z": 0}, "Вещь вернулась как была")
    a.click("[data-b=b1]")
    p.keyboard.press("Delete")
    p.clock.fast_forward(7000)
    a.eq(lambda: board(a, "b1"), None, "Убранное ушло из базы")
    a.step("🏆 случайно → «Отменить»: желание точно как было, даже если список перезагрузился")
    row = "()=>JSON.stringify(DB.wishes.find(w=>w.id==='wb'))"
    was = a.js(row)
    a.click("[data-act=wi-done]")
    a.eq(lambda: a.js("()=>!!DB.wishes.find(w=>w.id==='wb').done_on"), True, "Исполнено — в базе")
    a.js("()=>load()")
    p.locator("#toast [data-act=toast-undo]").click()
    a.eq(lambda: a.js(row), was, "Желание в базе как было")
    a.eq(a.js("()=>wById('wb').done_on"), None, "На экране не исполнено")
    expect(p.locator("[data-act=wi-done].acc")).to_have_count(0)


def c27(a):
    """Мелочи 23.12 на телефоне: «?», пустая доска, надпись сдвига у края."""
    p = a.p
    a.step("«?»")
    help_btn(a)
    a.step("пустая доска")
    open_board(a, "wl")
    expect(p.locator("#wb .wb-hint")).to_contain_text("на компьютере")
    a.eq(a.js("()=>{const h=document.querySelector('.wb-hint');return h.scrollHeight<=h.clientHeight&&document.documentElement.scrollWidth<=375}"), True, "Подсказка помещается")
    a.step("надпись «тяни картинку» — у нижнего края")
    a.js("()=>{WISH.move={id:'wl',x:50,y:50};render()}")
    r = a.js("()=>{const b=document.querySelector('.w-banner.move'),s=getComputedStyle(b,'::after');return [s.left,s.bottom,parseFloat(s.top)>b.clientHeight*.6]}")
    a.eq(r, ["10px", "10px", True], "Место надписи")


def c28(a):
    """Памятка вещи: пачек несколько — уходит одна, памятка остаётся; последняя — памятка убрана."""
    p = a.p
    a.js("()=>{DB.w_items.find(x=>x.id==='it1').packs=[{on:'2026-07-31'},{on:'2099-01-15'}]}")
    for left, text in ((1, "Пачка убрана, памятка — про следующую"), (0, "Срок у вещи снят, памятка убрана")):
        a.step(f"✓ без нового срока, останется памяток: {left}")
        a.js("()=>openMemoDone('mi1')")
        p.locator("#m-plan").fill("")
        a.click("#modal [data-act=memo-done-save]")
        expect(p.locator("#toast")).to_contain_text(text)
        a.eq(a.js("()=>MEMO.list.filter(m=>m.id==='mi1').length"), left, "Памяток осталось")


def c29(a):
    a.step("лекарство из «Питомцев» — обычная задача, не привычка")
    med = dict(kind="task", pet="cat", repeat_unit="day", repeat_every=1, repeat_from="due", remind_at="09:00:00")
    before = a.js("()=>flowerState()")
    mk(a, id="доза", d=0, o=dict(med, repeat_until=a.js("()=>addDays(today(),1)")))
    mk(a, id="доза-вчера", d=-1, o=dict(med, repeat_until=a.js("()=>addDays(today(),3)")))
    mk(a, id="доза-конец", d=-1, o=dict(med, repeat_until=a.js("()=>addDays(today(),-1)")))
    a.eq(a.js("()=>flowerState()"), before, "Цветок изменился от лекарства")
    a.eq(a.js("()=>{S.view='habits';render();const h=document.querySelector('#app').textContent;return [h.includes('Пить воду'),h.includes('доза')]}"), [True, False], "Вкладка «Привычки»: привычка есть, лекарства нет")
    a.eq(a.js("()=>{S.view='today';render();return document.querySelector('#app').textContent.includes('доза')}"), True, "Доза на «Сегодня»")
    get = "id=>{const t=DB.tasks.find(x=>x.id===id);return [t.due_date&&daysBetween(today(),t.due_date),!!t.done_on,DB.task_log.filter(l=>l.task_id===id).map(l=>l.status).join()]}"
    a.step("отметить, снять, последний день курса")
    a.js("()=>complete(byId('доза'))")
    a.eq(lambda: a.js(get, "доза"), [1, False, "done"], "Следующая доза завтра")
    a.js("()=>undo(byId('доза'))")
    a.eq(lambda: a.js(get, "доза"), [0, False, ""], "Отметку сняли")
    a.js("async()=>{await complete(byId('доза'));await complete(byId('доза'))}")
    a.eq(lambda: a.js(get, "доза"), [1, True, "done,done"], "После последнего дня курс закрыт")
    a.step("утром «не сделано» — одна доза на сегодня, а не две")
    a.js("async()=>{S.rv={};for(const t of reviewList())S.rv[rvKey(t)]=t.id.startsWith('доза')?'no':'yes';await rvSave()}")
    a.eq(lambda: a.js(get, "доза-вчера"), [-1, False, "moved"], "Вчерашняя доза: срок прежний")
    a.eq(a.js(get, "доза-конец"), [-1, True, "moved"], "Последний день прошёл — курс закрыт")
    a.js("()=>complete(byId('доза-вчера'))")
    a.eq(lambda: a.js(get, "доза-вчера"), [1, False, "moved,done"], "Дальше — завтра, сегодня второй дозы нет")


def c30(a):
    """Рабочий режим вырезан 24.12.2026: рабочее не видно нигде, личное на месте, в базе ничего не тронуто."""
    a.step("рабочие и похожие на них личные задачи")
    a.js("""async()=>{
      DB.sections.push({id:'w1',name:'РАБраздел',color:'#4488aa',space:'work',position:9,created_at:'2026-09-01T10:00:00Z'});
      const T=(id,o)=>DB.tasks.push({id,title:id,kind:'task',done_on:null,section_id:null,position:0,created_at:'2026-09-01T10:00:00Z',updated_at:null,repeat_from:'due',...o});
      const t=today(), y=addDays(t,-1), w={section_id:'w1',space:'work'};
      T('РАБ-сегодня',{...w,due_date:t}); T('РАБ-вчера',{...w,due_date:y}); T('РАБ-без-раздела',{space:'work',due_date:t});
      T('РАБ-поле-личное',{section_id:'w1',space:'personal',due_date:t}); T('РАБ-начата',{...w,start_date:y}); T('РАБ-без-срока',w);
      T('РАБ-встреча',{...w,kind:'event',due_date:t,start_time:'11:00:00'}); T('РАБ-привычка',{...w,kind:'habit',due_date:t,repeat_unit:'day',repeat_every:1});
      T('РАБ-проект',{...w,project_id:'p1',plan_date:t,due_date:t}); T('РАБ-сделана',{...w,due_date:t,done_on:t});
      DB.task_log.push({id:'wl',task_id:'РАБ-сделана',done_on:t,due_was:t,status:'done',created_at:new Date().toISOString()});
      T('ЛИЧ-в-личном-разделе',{section_id:'s2',space:'work',due_date:t}); T('ЛИЧ-пачкой',{section_id:'s2',space:'work',due_date:t}); T('ЛИЧ-без-раздела',{space:'personal',due_date:t}); T('ЛИЧ-вчера',{section_id:'s2',space:'personal',due_date:y});
      T('ЛИЧ-встреча',{kind:'event',space:'personal',due_date:t,start_time:'12:00:00'}); T('ЛИЧ-привычка',{kind:'habit',space:'personal',due_date:t,repeat_unit:'day',repeat_every:1});
      window.WAS=JSON.stringify([DB.tasks,DB.sections]); await load()}""")
    text = "v=>{S.view=v;S.section=undefined;render();return document.body.textContent}"
    for v in ("today", "calendar", "sections", "habits", "read"):
        a.step("вкладка " + v)
        got = a.js(text, v)
        a.eq([w for w in ("РАБ", "💼", "Шаблоны", "Проекты") if w in got], [], "Лишнее на экране")
    for v, names in (("today", ["ЛИЧ-в-личном-разделе", "ЛИЧ-без-раздела", "ЛИЧ-вчера", "ЛИЧ-встреча"]), ("habits", ["ЛИЧ-привычка"])):
        a.step("личное на вкладке " + v)
        got = a.js(text, v)
        a.eq([n for n in names if n not in got], [], "Пропало личное")
    a.step("утренняя проверка, подпунктом к, архив")
    a.eq(a.js("()=>reviewList().map(t=>t.title).filter(t=>/^(РАБ|ЛИЧ-вчера)/.test(t))"), ["ЛИЧ-вчера"], "Утренняя проверка")
    a.eq(a.js("()=>{S.merge={q:''};const r=mergeCands(byId('ЛИЧ-вчера'));S.merge=null;return r.filter(t=>t.title.startsWith('РАБ')).length}"), 0, "Рабочие в списке «Подпунктом к»")
    a.js("()=>openArchive()")
    a.eq(lambda: a.js("()=>!!(S.arch&&S.arch.logs)"), True, "Архив открылся")
    a.eq(a.js("()=>S.arch.logs.filter(l=>l.t.title.startsWith('РАБ')).length"), 0, "Рабочие в архиве")
    a.js("()=>closeModal()")
    a.eq(a.js("()=>JSON.stringify([DB.tasks,DB.sections])===WAS"), True, "База не изменилась от просмотра")
    a.step("окно задачи, «Изменить несколько», справка")
    a.js("()=>openEdit(byId('ЛИЧ-без-раздела'))")
    got = a.p.locator("#modal").text_content()
    a.eq([w for w in ("РАБ", "План и время", "Делать после", "Потрачено", "шаблон") if w in got], [], "Лишнее в окне задачи")
    a.js("()=>{closeModal();S.pick=new Set(['ЛИЧ-без-раздела','ЛИЧ-вчера']);openBulk()}")
    got = a.p.locator("#modal").text_content()
    a.eq([w for w in ("РАБ", "План:", "Займёт") if w in got], [], "Лишнее в «Изменить несколько»")
    a.eq("Размер" in got and "Картинка" in got, True, "Размер и картинка в «Изменить несколько»")
    a.js("()=>{closeModal();S.pick=null;render()}")
    a.eq(a.js("()=>/💼|[Шш]аблон|рабоч(ий|ем) режим/.test(JSON.stringify([HELP,HELP_KINDS]))"), False, "Рабочий режим в справке")
    a.step("«Изменить несколько» → «Без раздела»: задача с рабочей пометкой не пропадает")
    a.js("()=>{S.pick=new Set(['ЛИЧ-пачкой']);openBulk();document.getElementById('b-section').value='';return saveBulk()}")
    a.eq(a.js("()=>{const t=byId('ЛИЧ-пачкой');return t?String(t.section_id):'пропала'}"), "null", "Задача осталась, раздел снят")
    a.step("«Изменить несколько» → «Событие»: без даты не остаётся (как в окне задачи), чужие даты целы")
    a.js("()=>{DB.tasks.push({...DB.tasks.find(t=>t.id==='ЛИЧ-пачкой'),id:'ЛИЧ-без-срока',title:'ЛИЧ-без-срока',due_date:null});return load()}")
    a.js("()=>{S.pick=new Set(['ЛИЧ-без-срока','ЛИЧ-вчера']);window.VCH=byId('ЛИЧ-вчера').due_date;openBulk();document.getElementById('b-kind').value='event';return saveBulk()}")
    a.eq(a.js("()=>{const t=byId('ЛИЧ-без-срока');return [t.kind,t.due_date===today(),byId('ЛИЧ-вчера').due_date===VCH]}"), ["event", True, True], "Событие без срока встало на сегодня")
    a.js("()=>{DB.tasks.find(t=>t.id==='ЛИЧ-вчера').kind='task';return load()}")
    a.step("удалить личный раздел: задача с рабочей пометкой не пропадает")
    a.js("()=>{window.confirm=()=>true;S.view='sections';render();openSection(S.sections.find(s=>s.id==='s2'))}")
    a.click("#modal [data-act=s-delete]")
    a.eq(lambda: a.js("()=>DB.sections.some(s=>s.id==='s2')"), False, "Раздел удалён")
    a.js("()=>{DB.tasks.forEach(t=>{if(t.section_id==='s2')t.section_id=null});return load()}")  # как в базе: on delete set null
    a.eq(lambda: a.js("()=>!!byId('ЛИЧ-в-личном-разделе')"), True, "Задача осталась на экране")
    a.eq(a.js("()=>DB.tasks.filter(t=>t.title.startsWith('РАБ')).length+' '+DB.sections.some(s=>s.id==='w1')"), "10 true", "Рабочее цело в базе")


def c31(a):
    """Плавность: движение есть там, где задумано, нажатий не держит и следов не оставляет."""
    p = a.p
    phone = p.viewport_size["width"] < 600
    # каждое движение записываем: что двигалось, откуда и сколько миллисекунд
    a.js("""()=>{window.AN=[];const f=Element.prototype.animate;Element.prototype.animate=function(k,o){
        AN.push({c:this.className.baseVal??this.className,t:(k[0]&&k[0].transform)||'',o:k[0]&&k[0].opacity,ms:o.duration,fix:getComputedStyle(this).position==='fixed',id:this.querySelector&&this.querySelector('[data-id]')?.dataset.id});return f.apply(this,arguments)}}""")
    LEFT = "()=>document.querySelectorAll('.slider,.melt,.leaving').length"

    def did(code):
        """сделать и вернуть движения, которые начались сразу"""
        a.pause()
        a.js("()=>{AN.length=0}")
        a.js(code)
        return a.js("()=>AN")

    def rest():
        a.still()
        a.pause()
        a.eq(lambda: a.js(LEFT), 0, "После движения остались следы")
    press = lambda s: "()=>{document.querySelector(%r).click()}" % s
    a.still()
    a.step("вкладки: выделение едет, экран въезжает со своей стороны, меню и «+» стоят")
    for v, side in (("sections", 32), ("calendar", -32), ("today", -32)):
        an = did(press(f"nav.bottom [data-v={v}]"))
        a.eq(sum(x["c"] == "slider" for x in an) >= 1, True, "Выделение вкладки не едет")
        a.eq(any(x["t"] == f"translateX({side}px)" for x in an), True, f"«{v}» въезжает не с той стороны")
        a.eq([x["c"] for x in an if "translateX" in x["t"] and x["fix"]], [], "Поехало то, что закреплено")
        a.eq(a.js("()=>document.documentElement.scrollWidth<=innerWidth"), True, "Экран едет вбок")
        rest()
    a.step("вкладка после прокрутки вниз тоже въезжает")
    a.js("()=>{document.querySelector('nav.bottom [data-v=sections]').click();scrollTo(0,99999)}")
    rest()
    a.eq(any("translateX" in x["t"] for x in did(press("nav.bottom [data-v=today]"))), True, "После прокрутки экран не въехал")
    rest()
    a.step("быстрые нажатия не теряются, нажатие во время движения работает")
    a.js("()=>{for(const v of ['calendar','habits','read','today','sections'])document.querySelector(`nav.bottom [data-v=${v}]`).click();document.querySelector('.fab').click()}")
    a.eq(a.js("()=>[S.view,document.querySelector('nav.bottom .on').dataset.v,!!document.querySelector('#modal #f-title')]"), ["sections", "sections", True], "Быстрые нажатия потерялись")
    a.step("вкладки окна: выделение едет, окно не меняется")
    rest()
    an = did(press("#modal [data-act=e-tab][data-v=repeat]"))
    a.eq((sum(x["c"] == "slider" for x in an), any(x["t"] == "translateX(16px)" for x in an)), (1, True), "Вкладка окна без движения")
    rest()
    a.step("окно закрывается: убрано сразу, под тающей копией всё нажимается")
    a.eq(a.js("""()=>{document.querySelector('#modal [data-act=close]').click();return new Promise(ok=>setTimeout(()=>{const l=document.querySelector('.leaving'),e=document.elementFromPoint(innerWidth/2,innerHeight/2);
        ok([!!document.querySelector('#modal .sheet'),!!l,l&&l.querySelectorAll('[id],[data-act]').length,!!e.closest('.leaving')])}))}"""), [False, True, 0, False], "Закрытие окна")
    rest()
    a.step("задача открывается от своего кружка")
    a.click("nav.bottom [data-v=today]")
    rest()
    a.js("()=>{AN.length=0}")
    a.click(p.locator("#app .task .body").first)
    a.eq(lambda: a.js("()=>AN.some(x=>/sheet/.test(x.c)&&x.t==='scale(.8)')&&document.querySelector('#modal .sheet').style.transformOrigin!==''"), True, "Окно не от задачи")
    a.click("#modal [data-act=close]")
    rest()
    a.step("отметка: строка тает, остальные съезжаются, отмечена одна; «Отменить» возвращает")
    b = p.locator("#app .task [data-act=done]").first
    tid = b.get_attribute("data-id")
    n = a.logs(tid)
    a.js("()=>{AN.length=0}")
    a.click(b)
    a.eq(lambda: a.logs(tid) - n, 1, "Отметок")
    a.eq(lambda: a.js("()=>AN.some(x=>/melt/.test(x.c))&&AN.some(x=>/^task/.test(x.c)&&/^translate\\(/.test(x.t))"), True, "Строка не растаяла или соседние не съехали")
    a.eq(p.locator("#toast.show").count(), 1, "Нет сообщения")
    a.click("#toast [data-act=toast-undo]")
    a.eq(lambda: a.logs(tid) - n, 0, "«Отменить» не вернула")
    rest()
    a.step("обновление раз в минуту ничего не двигает")
    a.js("()=>{AN.length=0}")
    a.js("()=>load()")
    a.eq(a.js("()=>AN.filter(x=>/^translate/.test(x.t)||x.c==='slider').length"), 0, "Экран шевелится сам по себе")
    a.step("желание открывается из картинки плитки, назад — слева")
    a.js("()=>{WISH.open=null;WISH.group='all';WISH.chip=null;wishMode(true)}")
    rest()
    an = did(press('.w-card[data-id=wb]'))
    a.eq(any("w-banner" in x["c"] and "scale(" in x["t"] and x["ms"] == 260 for x in an), True, "Желание не из картинки")
    rest()
    an = did(press("[data-act=wi-back]"))
    a.eq(any(x["t"] == "translateX(-32px)" for x in an), True, "Назад без движения")
    rest()
    a.step("поиск: пока печатают, ничего не двигается")
    a.js(press("[data-act=wi-find]"))
    rest()
    a.eq(did("()=>{const q=document.getElementById('wi-find');q.focus();q.value='л';q.dispatchEvent(new Event('input',{bubbles:true}));render()}"), [], "Экран двигается при наборе")
    a.js("()=>{WISH.find=null;wishMode(false)}")
    rest()
    if not phone:
        a.step("нажатие у самого края кнопки не теряется")
        for sel, ok in ((".fab", "#modal #f-title"), ("nav.bottom [data-v=calendar]", "body.v-calendar"), (".cal .day >> nth=9", ".cal .day.sel >> nth=0")):
            r = p.locator(sel).bounding_box()
            day = p.locator(sel).get_attribute("data-d")
            a.pause()
            p.mouse.move(r["x"] + 1, r["y"] + r["height"] / 2)
            p.mouse.down()
            p.wait_for_timeout(180)
            p.mouse.up()
            expect(p.locator(ok), f"Нажатие у края {sel} потерялось").to_be_visible()
            if day:
                a.eq(a.js("()=>S.day"), day, "Нажатие у края дня потерялось")
            if "fab" in sel:
                a.click("#modal [data-act=close]")
            rest()
    a.step("анимация в системе выключена — движения нет")
    p.emulate_media(reduced_motion="reduce")
    an = did("()=>{document.querySelector('nav.bottom [data-v=sections]').click();document.querySelector('.fab').click();document.querySelector('#modal [data-act=close]').click()}")
    p.wait_for_timeout(100)
    a.eq((a.js("()=>AN"), a.js(LEFT)), ([], 0), "Движение при выключенной анимации")
    p.emulate_media(reduced_motion="no-preference")
    a.step("движение сломалось — задача всё равно записана")
    a.js("()=>{Element.prototype.animate=()=>{throw new Error('проба')}}")
    add(a, "ПЛАВНОСТЬ сбой")
    a.eq(lambda: len(a.tasks("ПЛАВНОСТЬ сбой")), 1, "Задача не записалась")
    a.bad[:] = [x for x in a.bad if "проба" not in x]
    a.step("motion.js не загрузился — всё работает")
    p.route("**/motion.js", lambda r: r.abort())
    p.reload()
    expect(p.locator("#app .task").first, "Без motion.js не открылось").to_be_visible()
    a.js("()=>offerHide(true)")  # утреннее окно
    add(a, "ПЛАВНОСТЬ без файла")
    a.eq(lambda: len(a.tasks("ПЛАВНОСТЬ без файла")), 1, "Без motion.js задача не записалась")


def c32(a):
    """Срок не перескакивает, утром одна кнопка ✓: без неё — «не сделано» (её решение 31.12.2026)."""
    p = a.p
    a.step("утреннее окно: одна кнопка, «Сохранить» доступна сразу")
    mk(a, id="СРОК долг", d=-3)
    mk(a, id="СРОК сделала", d=-1)
    mk(a, id="СРОК привычка", d=-1, o=dict(kind="habit", repeat_unit="day", repeat_every=1, checklist=[{"t": "раз"}, {"t": "два"}]))
    a.js("()=>{S.moHid=null;renderReview()}")
    expect(p.locator("#modal .sheet.morning"), "Утреннее окно не открылось").to_be_visible()
    a.eq(p.locator("#modal [aria-label='Не сделано']").count(), 0, "Кнопка ✕ осталась")
    a.eq(p.locator("#modal .rv-list .task", has_text="СРОК долг").locator("button").count(), 1, "Кнопок у задачи")
    expect(p.locator("#modal [data-act=mo-save]"), "«Сохранить» недоступна").to_be_enabled()
    b = '#modal [data-act=r-yes][data-id="СРОК сделала"]'
    a.click(b)
    expect(p.locator("#modal .rv-count"), "Счёт").to_contain_text("сделано 1 из")
    a.click(b)
    expect(p.locator("#modal .rv-count"), "✓ не снимается").to_contain_text("сделано 0 из")
    a.click(b)
    a.click('#modal [data-act=r-sy][data-id="СРОК привычка"] >> nth=0')
    a.click("#modal [data-act=mo-save]")
    expect(p.locator("#modal .sheet"), "Окно не закрылось или спрашивает снова").to_have_count(0)
    a.step("что записалось")
    get = "id=>{const t=DB.tasks.find(x=>x.id===id);return [daysBetween(today(),t.due_date),!!t.done_on,DB.task_log.filter(l=>l.task_id===id).map(l=>l.status+(l.part||'')).join()]}"
    a.eq(a.js(get, "СРОК долг"), [-3, False, "moved"], "Без ✓: срок прежний")
    a.eq(a.js(get, "СРОК сделала"), [-1, True, "done"], "С ✓")
    a.eq(a.js(get, "СРОК привычка"), [0, False, "missed0.5"], "Привычка наполовину")
    a.eq(a.js("()=>{const t=byId('СРОК долг');return [petLate(t),reviewList().includes(t),(occurrences(today(),today())[today()]||[]).some(o=>o.t===t&&o.kind==='due')]}"), [3, False, True], "Просрочка от срока; второй раз не спрашивать; в календаре на сегодня")
    a.eq(a.js("()=>{S.view='today';render();return document.querySelector('#app').textContent.includes('СРОК долг')}"), True, "Осталась на «Сегодня»")
    a.eq(a.js("async()=>{const b=DB.task_log.length;await rvSave();return DB.task_log.length-b}"), 0, "Повторное сохранение ничего не пишет")
    a.step("окно задачи показывает её срок; завтра спросит снова")
    a.eq(a.js("()=>{DB.task_log.find(l=>l.task_id==='СРОК долг').moved_to=addDays(today(),-1);return load().then(()=>[reviewList().some(t=>t.id==='СРОК долг'),byId('СРОК долг').due_date===addDays(today(),-3)])}"), [True, True], "На следующее утро")
    a.step("без связи — так же")
    net(a, True)
    a.js("()=>call(sb.rpc('miss_task',{p_task:'СРОК долг',p_today:today()})).then(()=>load())")
    a.eq(a.js("()=>{const t=byId('СРОК долг');return [daysBetween(today(),t.due_date),reviewList().includes(t)]}"), [-3, False], "Копия на устройстве")
    net(a, False)
    a.eq(lambda: a.js("()=>OFF.count()"), 0, "Осталось неотправленное")
    a.eq(a.js(get, "СРОК долг"), [-3, False, "moved,moved"], "После связи")


def c33(a):
    p = a.p
    phone = p.viewport_size["width"] < 600
    a.step("события — первыми в дне, плашкой")
    # свой день через месяц: чужие дела туда не попадают
    d = a.js("""()=>{const d=addMonths(today(),1).slice(0,8)+'15',m=(id,o)=>DB.tasks.push({id,title:id,kind:'task',position:0,space:'personal',due_date:d,done_on:null,...o});
        m('КАЛ рано',{start_time:'08:00:00'});m('КАЛ а');m('КАЛ б');m('КАЛ в');m('КАЛ приём',{kind:'event',start_time:'10:30:00',end_time:'11:30:00'});m('КАЛ отпуск',{kind:'event'});return d}""")
    a.js("d=>load().then(()=>{S.view='calendar';S.cal.mode='month';S.month=d.slice(0,8)+'01';S.day=d;render()})", d)
    cell = p.locator(f'.cal .day[data-d="{d}"]')
    lines = lambda: [x.strip() for x in cell.locator(".ci").all_text_contents() if "КАЛ" in x]
    if phone:
        expect(cell.locator(".evt"), "Плашка с временем").to_have_text("10:30+1")
        a.eq(a.js("()=>{const h=[...document.querySelectorAll('.cal .day')].map(x=>x.getBoundingClientRect().height);return Math.max(...h)-Math.min(...h)<1||h.map(Math.round).join()}"), True, "Клетки разной высоты")
        a.eq(cell.evaluate("e=>e.scrollHeight<=e.clientHeight+1"), True, "Плашка и точки не помещаются в клетку")
    else:
        a.eq(lines()[:2], ["10:30 КАЛ приём", "КАЛ отпуск"], "Месяц: порядок")
        a.eq(cell.locator(".ci.e").count(), 2, "Плашек")
        expect(cell.locator(".more"), "Остальное — счётом").to_be_visible()
    a.step("неделя")
    a.click("[data-act=cal-mode][data-v=week]")
    a.eq(lines()[:3], ["10:30 КАЛ приём", "КАЛ отпуск", "08:00 КАЛ рано"], "Неделя: порядок")
    a.step("список дня: события сверху и один раз, свободное время — с их учётом")
    a.eq(p.locator(".evs .task .title").all_text_contents(), ["КАЛ приём", "КАЛ отпуск"], "События")
    a.eq(p.locator("#app .task", has_text="КАЛ приём").count(), 1, "Событие показано дважды")
    a.eq(p.locator(".free").all_text_contents(), ["Свободно 00:00–08:00", "Свободно 08:00–10:30", "Свободно 11:30–24:00"], "Свободное время")
    a.eq(a.js("()=>document.documentElement.scrollWidth<=innerWidth"), True, "Экран едет вбок")


CHECKS = [("Автотесты страницы", c1, 1400, 900, "/test-mock.html?test"), ("Новая задача: пустое и двойной Enter", c2, 1400, 900, "/test"),
          ("Двойной щелчок по кружку", c3, 1400, 900, "/test"), ("Удаление и «Отменить»", c4, 1400, 900, "/test"),
          ("Окно задачи не прыгает", c5, 1400, 900, "/test"), ("Телефон 375", c6, 375, 812, "/test"),
          ("Низ: телефон", c7, 375, 812, "/test"), ("Низ: ПК 1024", c7, 1024, 768, "/test"),
          ("Желания: телефон 375", c9, 375, 812, "/test"), ("Утреннее окно: «Скрыть»", c10, 1400, 900, "/test"),
          ("Быстрое меню: ПК", c11, 1400, 900, "/test"), ("Быстрое меню: телефон", c11, 375, 812, "/test"),
          ("Без связи: новая задача", c13, 375, 812, "/test"), ("Без связи: отметки", c14, 1400, 900, "/test"),
          ("Без связи: ответ потерялся", c15, 1400, 900, "/test"), ("Без связи: спор устройств", c16, 1400, 900, "/test"),
          ("Без связи: честные отказы", c17, 375, 812, "/test"),
          ("Список покупок и дата платежа", c18, 1400, 900, "/test"), ("Список покупок: телефон", c19, 375, 812, "/test"),
          ("Без связи: покупки и платежи", c20, 375, 812, "/test"), ("Покупки: повтор и два устройства", c21, 1400, 900, "/test"),
          ("Доска желания: ПК", c22, 1400, 900, "/test"), ("Доска желания: телефон", c23, 375, 812, "/test"),
          ("Желания: находки 23.12", c24, 1400, 900, "/test"), ("Желания: полоса групп", c25, 375, 812, "/test"),
          ("Желания: мелочи 23.12, ПК", c26, 1400, 900, "/test"), ("Желания: мелочи 23.12, телефон", c27, 375, 812, "/test"),
          ("Памятка вещи: несколько пачек", c28, 1400, 900, "/test"),
          ("Лекарство кота — не привычка", c29, 1400, 900, "/test"),
          ("Рабочее не видно: ПК", c30, 1400, 900, "/test"), ("Рабочее не видно: телефон", c30, 375, 812, "/test"),
          ("Плавность: ПК", c31, 1400, 900, "/test"), ("Плавность: телефон", c31, 375, 812, "/test"),
          ("Срок на месте, утром одна кнопка", c32, 1400, 900, "/test"), ("Срок на месте, телефон", c32, 375, 800, "/test"),
          ("События в календаре", c33, 1400, 900, "/test"), ("События в календаре, телефон", c33, 375, 812, "/test")]


# ---------------- запуск ----------------
class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64  # страница просит полтора десятка файлов сразу; при 5 часть отваливалась


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def reason(e):
    s = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).strip()
    lines = [l.strip() for l in s.splitlines() if l.strip()]
    head = lines[0] if lines else type(e).__name__
    if isinstance(e, PWError):
        loc = next((l for l in lines if "waiting for" in l), "")
        return head if not loc else "не удалось нажать или дождаться: " + loc.replace("waiting for", "").strip(" -")
    return head


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--docs", default=DOCS)
    ap.add_argument("--only", type=int, choices=range(1, len(CHECKS) + 1))
    ap.add_argument("--limit", type=float, default=LIMIT)
    ap.add_argument("--channel", default="msedge")
    o = ap.parse_args()
    if not os.path.exists(os.path.join(o.docs, "test-mock.html")):
        print("Нет тестовой страницы:", os.path.join(o.docs, "test-mock.html"))
        return 2
    try:
        html = page_html(o.docs)
    except RuntimeError as e:
        print(e)
        return 2

    def too_long():
        print(f"Не уложились в {o.limit:g} с — остановлено, проверки не закончены", flush=True)
        os._exit(2)
    w = threading.Timer(o.limit, too_long)
    w.daemon = True
    w.start()

    srv = Server(("127.0.0.1", 0), functools.partial(Quiet, directory=o.docs))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    t0, bad, done = time.time(), 0, 0
    with sync_playwright() as pw:
        try:
            br = pw.chromium.launch(channel=o.channel, headless=True)
        except PWError as e:
            print("Браузер не запустился:", str(e).splitlines()[0])
            return 2
        for n, (title, fn, width, height, path) in enumerate(CHECKS, 1):
            if o.only and o.only != n:
                continue
            a, t, err = None, time.time(), None
            try:
                a = App(br, base, html, width, height, path)
                fn(a)
                if a.bad:
                    err = "; ".join(dict.fromkeys(a.bad))
            except (AssertionError, PWError) as e:
                err = reason(e) + (" | " + "; ".join(dict.fromkeys(a.bad)) if a and a.bad else "")
            except Exception as e:
                err = f"{type(e).__name__}: {e}"
            done += 1
            if err:
                bad += 1
                print(f"НЕ ПРОШЛА {n}. {title} — шаг «{a.where if a else 'открытие'}»: {err}", flush=True)
            else:
                print(f"прошла    {n}. {title} ({time.time() - t:.1f} с)", flush=True)
            if a:
                a.ctx.close()
        br.close()
    print(f"\n{'Всё прошло' if not bad else 'Не прошло: %d' % bad} — проверок {done}, {time.time() - t0:.0f} с")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
