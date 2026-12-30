# GLLmolfar CLI

<img alt="GLL MOLFAR синіми пікселями" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/logo.gif">

**Безкоштовна альтернатива Screaming Frog з відкритим кодом для командного рядка: без ліміту 500 URL, без реєстрації, без Java.** Перевіряє технічне SEO сайту і його готовність до ШІ-пошуку (GEO): що зламано або повільне, які сторінки приходять ШІ-краулерам порожніми, куди йде вага посилань і які сторінки кажуть те саме.

[English](https://github.com/Olexan-art/gllmolfar-cli/blob/main/README.md) · Українська

```sh
npm i -g gllmolfar
gllmolfar
```

Перший запуск питає, що вам потрібно, і встановлює лише це.

**Чому GLLmolfar CLI**

- **Встановлюється за секунду-дві.** 3 пакети, 0 вразливостей у `npm audit`; без Playwright, без завантаження браузера, нічого не треба компілювати.
- **Локально і приватно.** Без реєстрації, без ключів, без телеметрії. Скани і тексти сторінок лишаються на вашому комп’ютері, якщо ви самі не оберете OpenRouter.
- **Для великих сайтів.** `--smart` читає вибірку на сайтах від 100 000 сторінок; внутрішній PageRank; теми визначає невелика модель на вашому процесорі.
- **Працює всюди.** CI, сервер через SSH (`--on`), будь-який агент через MCP і [безкоштовний скіл для агентів](https://github.com/Olexan-art/gllmolfar-cli-skill).

**Запитайте свого ШІ-агента.** Один раз виконайте `gllmolfar connect`, а потім питайте Claude Code, Codex або Hermes:

- «Проскануй example.com і скажи, що виправити спершу.»
- «Які розділи гальмують сайт?»
- «Куди йде внутрішня вага посилань?»
- «Які сторінки кажуть те саме?»
- «Я виклав виправлення. Доведи, що помилок більше немає.»

> **Потрібно більше?** [GLLmolfar Desktop](https://www.getlooploop.com/gllmolfar) додає рендеринг JavaScript (SPA), Google Search Console, дошку змін і глибші аналітичні моделі.
> Він відкриває той самий файл скану `.recpack`, тож сканувати двічі не доведеться.

<img alt="Скан 500 сторінок getlooploop.com від початку до кінця: кожен піксель це сторінка, кожен блок колонок це розділ" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/crawl.gif">

Працює всюди, де є консоль і Node.js 22.15 або новіший: Linux, Windows, macOS, сервер без екрана.

## Як користуватись

```sh
gllmolfar crawl https://your-site.com    # прочитати сайт; Ctrl+C зупиняє, та сама команда продовжує
gllmolfar errors                         # що виправити спершу
gllmolfar errors slow --out slow.csv     # сторінки однієї перевірки у файл
gllmolfar errors --since last            # що нове, що виправлено, що лишилось
gllmolfar sections                       # вага посилань, сторінки і швидкість за розділами
gllmolfar pagerank --top 20              # сторінки з найбільшою вагою
gllmolfar topics                         # про що сайт
gllmolfar twins                          # сторінки, які кажуть те саме
gllmolfar topics --map                   # теми як карта
gllmolfar embed --view site              # сторінки, далекі від теми сайту
gllmolfar embed --view headings          # заголовки, які не кажуть, про що сторінка
```

<img alt="gllmolfar errors: що не так, на скількох сторінках і де" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/errors.png">

<img alt="gllmolfar sections і gllmolfar pagerank: вага посилань, сторінки й швидкість за розділами, потім сторінки з найбільшою вагою" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/reports.gif">

## Оцінка

`gllmolfar errors` починається з одного числа від 0 до 100, а `errors --since last` показує, як воно змінилось: `Score: 76 -> 91 (+15)`. Це наш власний підрахунок, не Google, і складається він лише з перевірок, які ви бачите під ним:

| Група | Забирає щонайбільше | Усе забирає, коли проблема на такій частці сторінок | Перевірки |
|---|---|---|---|
| critical | 35 | 20% | broken, captcha, js |
| speed | 20 | 50% | slow |
| content | 25 | 50% | notitle, sametitle, copies, noh1, twins |
| technical | 20 | 50% | insecure, orphans, thin, nodesc; redirects, closed і deep рахуються наполовину, бо часто зроблені навмисно |

`redirects` рахує лише ті переадресації, на які веде сам сайт. Сторінка з відповіддю 410 прибрана навмисно, тож не вважається зламаною. Посилання, що досі ведуть на неї, показує перевірка `gone`, на оцінку вона не впливає.

Менша частка забирає пропорційно менше, а сторінка рахується в групі один раз. Оцінка ніколи не вища за частку сторінок, які вдалося прочитати. `twins` враховується лише після `gllmolfar topics`.

Коли прочитано тільки частину сайту, написано `Score (sample)`. Розумний скан читає більше там, де є проблеми, тож його оцінка зазвичай нижча, ніж була б для всього сайту. Порівнюйте вибірку з вибіркою.

## Великі сайти: розумний скан

`gllmolfar crawl https://shop.example --smart` читає 1 500 сторінок (або `--max N`) замість усіх. Адреси діляться на шаблони (`/catalog/*`, `/tag/*`). Програма помічає, в яких шаблонах є помилки, і читає там більше (Thompson sampling плюс математика). Наприкінці каже, скільки сторінок із помилками чекати в кожному шаблоні, з межами на 90%. Якщо в sitemap понад 5 000 адрес, `crawl` сам запитає, як читати.

## Один сайт, а піддомени на прохання

Скан читає лише сайт, який ви назвали. Сайт не може відправити його на інший домен: така переадресація записується разом з адресою, але сама сторінка не запитується. Якщо названий сайт лише веде кудись інде, скан зупиниться й скаже куди.

```sh
gllmolfar crawl https://example.com --subdomains    # також blog.example.com та інші
```

Кожен піддомен читається за власним robots.txt. З іншого хоста можуть братися тільки файли robots.txt і sitemap, якщо сайт тримає їх там. Сторінки інших доменів із них не читаються.

## Теми на вашому комп’ютері

`gllmolfar add embed` один раз встановлює невелику модель. Вона читає сторінки на процесорі, тексти нікуди не йдуть. Сторінки, які не змінились від минулого скану, вдруге не читаються. Модель обираєте ви, під час першого запуску або пізніше.

<img alt="gllmolfar add embed --model gemma: модель завантажено, готова до роботи" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/embed-install.gif">

<img alt="gllmolfar topics: модель читає 500 сторінок getlooploop.com і групує їх за темами (прискорено)" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/embed-topics.gif">

З тих самих векторів виходять три картини. Кожна віддає й свої числа через `--json`: 50 сторінок і скільки їх усього, більше з `--top N`, усі з `--out ФАЙЛ`.

- `gllmolfar topics --map`: кожна точка — сторінка, кожен острів — тема.
- `gllmolfar embed --view site`: наскільки кожна сторінка близька до теми сайту. Далека сторінка не завжди помилка: подивіться список і вирішіть.
- `gllmolfar embed --view headings`: title і заголовок порівняно з текстом під ними, найгірші зверху. Перший запуск ще раз читає тексти й триває кілька хвилин, далі відповідь збережена.

<img alt="gllmolfar topics --map: сторінки getlooploop.com збираються в теми" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/topics-map.gif">

<img alt="gllmolfar embed --view site: сторінки getlooploop.com за відстанню від теми сайту" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/view-site.gif">

<img alt="gllmolfar embed --view headings: заголовки порівняно з текстом сторінки" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/view-headings.gif">

| Модель | Завантаження | Для кого |
|---|---|---|
| `gemma` EmbeddingGemma 300M | 330 МБ | Типова: найточніша в наших тестах |
| `harrier` Harrier 270M | 364 МБ | Часом краща для української та польської |
| `e5` E5 small | 135 МБ | Для слабкого сервера: у кілька разів швидша, трохи менш точна |

Середовище для моделі займає ще близько 475 МБ.

```sh
gllmolfar models                  # що встановлено, що працює
gllmolfar models test             # порівнює моделі на вашому сайті
gllmolfar models use e5           # змінити; ollama:НАЗВА і lmstudio:НАЗВА теж працюють
gllmolfar models remove harrier   # звільнити місце
gllmolfar update                  # чи є новіша версія програми або моделі
gllmolfar update --apply          # встановлює новішу програму через npm
```

<img alt="gllmolfar models test: як часто модель знаходить потрібний текст, за мовами, і її швидкість" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/models.png">

Тест бере заголовки з вашого останнього скану й рахує, як часто модель знаходить текст, що стоїть під кожним, окремо для кожної мови, і як швидко вона читає. Змінити модель він радить лише тоді, коли різниця більша за випадкову.

Для слабкого сервера: `--use openrouter --model НАЗВА` з вашим ключем, тоді тексти йдуть до OpenRouter.

## Агенти й моделі

```sh
gllmolfar connect                 # дає краулер агенту: Claude Code, Codex або Hermes (MCP)
gllmolfar explain --use ollama    # модель читає звіт і каже, що виправити спершу
```

## Краулер на сервері, ви за ноутбуком

```sh
gllmolfar --on me@my-server crawl https://example.com   # запускає там, вікно можна закрити
gllmolfar --on me@my-server status                      # також pause, resume, stop, errors, topics
gllmolfar connect --on me@my-server                     # ваш агент тут керує краулером там
```

Усе йде звичайним SSH: порт відкривати не треба. GLLmolfar має бути встановлений на обох комп’ютерах.

## Правила на чужому сайті

Краулер завжди виконує robots.txt, вимкнути це не можна. Тримає Crawl-delay, на 429 і 503 робить паузу і йде повільніше, читає до 5 сторінок за секунду, CAPTCHA не обходить. Якщо CAPTCHA стоїть лише у формі входу, скан через неї не сповільнюється.

Коли одна сторінка відкривається за багатьма адресами з параметрами й сама називає основною адресу без них, читається кілька таких адрес, а решта пропускається. Скільки пропущено, видно наприкінці. Сторінки списків читаються завжди.

JavaScript не виконує. Не працює з сайтами в зонах .ru і .by. Телеметрії немає.

`--fail-on` приймає назви перевірок, за потреби з межею: `broken,slow:5%,thin:20`. `score:80` означає оцінку, нижчу за 80. `--detach` лишає скан працювати у фоні, `gllmolfar status` його показує.

Коди завершення: `0` усе гаразд, `2` знайдено те, про що просив `--fail-on`, `1` скан не вдався, `130` зупинено. Решта подробиць в [англійському README](https://github.com/Olexan-art/gllmolfar-cli/blob/main/README.md).

Apache-2.0. Знайшли помилку? [Напишіть нам](https://github.com/Olexan-art/gllmolfar-cli/issues).
