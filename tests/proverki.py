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
    p.locator("#f-title").press("Enter") if p.locator("#f-title").count() else None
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
    box = lambda: p.locator("#modal .sheet").bounding_box()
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
    expect(p.locator("#modal .rv-count"), "Отметка пропала, пока окно было скрыто").to_contain_text("отмечено 1")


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


CHECKS = [("Автотесты страницы", c1, 1400, 900, "/test-mock.html?test"), ("Новая задача: пустое и двойной Enter", c2, 1400, 900, "/test"),
          ("Двойной щелчок по кружку", c3, 1400, 900, "/test"), ("Удаление и «Отменить»", c4, 1400, 900, "/test"),
          ("Окно задачи не прыгает", c5, 1400, 900, "/test"), ("Телефон 375", c6, 375, 812, "/test"),
          ("Низ: телефон", c7, 375, 812, "/test"), ("Низ: ПК 1024", c7, 1024, 768, "/test"),
          ("Желания: телефон 375", c9, 375, 812, "/test"), ("Утреннее окно: «Скрыть»", c10, 1400, 900, "/test"),
          ("Быстрое меню: ПК", c11, 1400, 900, "/test"), ("Быстрое меню: телефон", c11, 375, 812, "/test")]


# ---------------- запуск ----------------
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

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=o.docs))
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
