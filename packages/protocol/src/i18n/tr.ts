import type { Catalog } from './translate.js';

/**
 * In Turkish: the texts of core and of this package (errors, holds, notices, notifications and the
 * wizard's options). A value of a message is named in braces; how to add or change one:
 * docs/TRANSLATING.md.
 */
const tr: Catalog = {
  'signed out: your network address changed': 'oturum kapandı: ağ adresiniz değişti',
  "signing in is not possible from one of Emberline's own containers":
    "Emberline'ın kendi konteynerlerinden giriş yapılamaz",
  "session cookies are not accepted from Emberline's own containers (an agent's preview could have replayed it)":
    "oturum çerezleri Emberline'ın kendi konteynerlerinden kabul edilmez (bir ajanın önizlemesi onu yeniden oynatmış olabilir)",
  'Host "{host}" is not allowed. Add it to EMBERLINE_ALLOWED_HOSTS.':
    '"{host}" sunucu adına izin verilmiyor. EMBERLINE_ALLOWED_HOSTS\'a ekleyin.',
  'cross-origin request rejected': 'başka bir siteden gelen istek reddedildi',
  'A task can have up to {max} labels.': 'Bir görevin en fazla {max} etiketi olabilir.',
  'A label can have up to {max} characters.': 'Bir etiket en fazla {max} karakter olabilir.',
  'A label cannot contain a comma.': 'Bir etikette virgül olamaz.',
  'It proposed labels that a task cannot have.': 'Bir görevin alamayacağı etiketler önerdi.',
  'login required': 'oturum açmanız gerekiyor',
  'This message no longer waits: the agent got it, or it was removed on another device.':
    'Bu mesaj artık beklemiyor: ajana ulaştı ya da başka bir cihazda silindi.',
  'Emberline stopped while it was sending this message, and cannot tell whether the agent got it. Look at its last answer, then send the message again or remove it.':
    'Emberline bu mesajı gönderirken durdu ve ajana ulaşıp ulaşmadığını bilemiyor. Ajanın son yanıtına bakın, sonra mesajı yeniden gönderin ya da silin.',
  'The agent did not start again, so it did not get this message.':
    'Ajan yeniden başlamadı, bu yüzden bu mesajı almadı.',
  'Another message already waits for this agent. Change that one instead.':
    'Bu ajanı bekleyen bir mesaj zaten var. Onu değiştirin.',
  'The agent has finished, so the message can be sent right away.':
    'Ajan bitirdi, mesaj hemen gönderilebilir.',
  'Fix what the browser check found': 'Tarayıcı denemesinde bulunanları düzelt',
  'A check of the app in the browser found these problems. Find the cause of each and fix it. A line that only says what works is no problem: keep it as it is.':
    'Uygulamanın tarayıcıdaki denemesi şu sorunları buldu. Her birinin nedenini bul ve düzelt. Yalnızca neyin çalıştığını söyleyen bir satır sorun değildir: onu olduğu gibi bırak.',
  'The repository or the branch to push to has changed since you agreed to it.':
    'Push edilecek depo ya da dal, onay vermenizden sonra değişti.',
  'The main workspace is on {branch}, not {working}.':
    'Ana çalışma alanı {branch} dalında, {working} dalında değil.',
  'This request is not followed any more.': 'Bu istek artık takip edilmiyor.',
  'Someone takes care of these problems already.': 'Bu sorunlarla zaten ilgileniliyor.',
  'Connect a repository first, or start without the push.':
    'Önce bir depo bağlayın ya da push olmadan başlatın.',
  'Done: your request for {project}': 'Tamam: {project} için isteğiniz',
  'Done: your request for a group of projects': 'Tamam: bir proje grubu için isteğiniz',
  'Merged but not pushed: {project}': 'Birleştirildi ama push edilmedi: {project}',
  'A task could not start: {project}': 'Bir görev başlatılamadı: {project}',
  'All agents have finished': 'Bütün ajanlar bitirdi',
  'Nothing works and nothing new starts. You can update or restart the server now.':
    'Çalışan bir şey yok ve yeni bir şey başlamıyor. Sunucuyu şimdi güncelleyebilir ya da yeniden başlatabilirsiniz.',
  'Nothing works and nothing new starts. Some agents still wait for your answer; a restart ends their sessions.':
    'Çalışan bir şey yok ve yeni bir şey başlamıyor. Bazı ajanlar hâlâ yanıtınızı bekliyor; yeniden başlatma onların oturumunu kapatır.',
  'Pick a time in the next 31 days.': 'Önümüzdeki 31 gün içinde bir zaman seçin.',
  'This run asks for nothing any more.': 'Bu çalıştırma artık bir şey sormuyor.',
  'A failed run has no question.': 'Başarısız bir çalıştırmanın sorusu yoktur.',
  'All of its tasks are done.': 'Bütün görevleri bitti.',
  'setup already completed': 'kurulum zaten tamamlanmış',
  "the admin password cannot be set from one of Emberline's own containers":
    "yönetici parolası Emberline'ın kendi konteynerlerinden belirlenemez",
  'the admin password can be set only from your own network: open Emberline by its address there, or set EMBERLINE_SETUP_FROM_ANYWHERE=true':
    "yönetici parolası yalnızca kendi ağınızdan belirlenebilir: Emberline'ı oradaki adresiyle açın ya da EMBERLINE_SETUP_FROM_ANYWHERE=true ayarlayın",
  'PROJECT.md in this project is a link or a folder. Replace it with an ordinary file first.':
    'Bu projedeki PROJECT.md bir bağlantı ya da klasör. Önce onu normal bir dosyayla değiştirin.',
  'Enter the value of {variable} for {name} again.': '{name} için {variable} değerini yeniden girin.',
  'too many failed attempts, try again in {minutes} minute':
    'çok fazla başarısız deneme, {minutes} dakika sonra yeniden deneyin',
  'too many failed attempts, try again in {minutes} minutes':
    'çok fazla başarısız deneme, {minutes} dakika sonra yeniden deneyin',
  'enter the code from your authenticator app': 'doğrulama uygulamanızdaki kodu girin',
  'this code is not right: check that the clocks of your phone and of the server agree, and take the newest code':
    'bu kod doğru değil: telefonunuzun ve sunucunun saatlerinin aynı olduğuna bakın ve en yeni kodu girin',
  'the second step is on already': 'ikinci adım zaten açık',
  'this took too long: start again': 'bu çok uzun sürdü: yeniden başlayın',
  'run first-time setup first': 'önce ilk kurulumu yapın',
  'invalid password': 'parola yanlış',
  'current password is incorrect': 'şu anki parola yanlış',
  'runner exec of {file} did not answer': "runner'daki {file} komutu yanıt vermedi",
  'timed out after {timeoutMs} ms': '{timeoutMs} ms sonra zaman aşımına uğradı',
  'output exceeded the size limit': 'çıktı boyut sınırını aştı',
  'exited with code {exitCode}': '{exitCode} koduyla sonlandı',
  'exited with code unknown': 'bilinmeyen bir kodla sonlandı',
  'invalid cron {label} value "{raw}"': 'cron {label} alanında geçersiz değer "{raw}"',
  'invalid cron {label} field "{field}"': 'cron {label} alanı geçersiz: "{field}"',
  'invalid cron step in {label}: "{part}"': 'cron {label} alanında geçersiz adım: "{part}"',
  'cron {label} "{part}" is out of range {min}-{max}':
    'cron {label} değeri "{part}", {min}-{max} aralığının dışında',
  'cron expression must have 5 fields (minute hour day-of-month month day-of-week) or an alias such as @daily':
    'cron ifadesinde 5 alan (dakika saat ayın-günü ay haftanın-günü) ya da @daily gibi bir kısa ad olmalı',
  'unknown time zone "{timeZone}"': 'bilinmeyen saat dilimi "{timeZone}"',
  'cron expression "{cronExpr}" never fires': 'cron ifadesi "{cronExpr}" hiçbir zaman çalışmaz',
  'Scheduled runs need Autonomous or Never ask; re-enable the job with one of them':
    'Zamanlanmış çalıştırmalar Otonom kip ya da Hiç sorma ister; işi bunlardan biriyle yeniden etkinleştirin',
  'no such project': 'böyle bir proje yok',
  'no such group': 'böyle bir grup yok',
  'no such project in this group': 'bu grupta böyle bir proje yok',
  '{name} is already in the group {group}.': '{name} zaten {group} grubunda.',
  'A project can only use another project of its group.':
    'Bir proje yalnızca kendi grubundaki başka bir projeyi kullanabilir.',
  'no such file in this group': 'bu grupta böyle bir dosya yok',
  'no such skill in this project': 'bu projede böyle bir beceri yok',
  'no such skill in this group': 'bu grupta böyle bir beceri yok',
  'A group can have {max} instruction files.': 'Bir grubun en fazla {max} talimat dosyası olabilir.',
  'A project can have {max} skills.': 'Bir projenin en fazla {max} becerisi olabilir.',
  'A group can have {max} skills.': 'Bir grubun en fazla {max} becerisi olabilir.',
  'There is already a skill named {name}.': '{name} adında bir beceri zaten var.',
  'The project already has skills with these names.': 'Projede bu adlarda beceriler zaten var.',
  'The group already has skills with these names.': 'Grupta bu adlarda beceriler zaten var.',
  'There is already a file named {name}.': '{name} adında bir dosya zaten var.',
  'The files that are on would be too long together. Switch another one off or shorten it.':
    'Açık olan dosyalar birlikte fazla uzun olur. Birini kapatın ya da bunu kısaltın.',
  '{file} must start with a name and a description between two lines of ---.':
    '{file}, iki --- satırı arasında bir ad (name) ve bir açıklama (description) ile başlamalı.',
  'There is no {file} in this folder.': 'Bu klasörde {file} yok.',
  'The skill {name} is too large: at most {files} files and {max} MB.':
    '{name} becerisi çok büyük: en fazla {files} dosya ve {max} MB.',
  'Two of these folders hold a skill named {name}.': 'Bu klasörlerin ikisinde {name} adında bir beceri var.',
  'A file name cannot have this character.': 'Dosya adında bu karakter olamaz.',
  'This is not a path inside a folder.': 'Bu, klasörün içinde bir yol değil.',
  'The skills could not be put into the worktree: {reason}': 'Beceriler çalışma ağacına konulamadı: {reason}',
  '1 task still waits for a task in another project.':
    '1 görev hâlâ başka bir projedeki bir görevi bekliyor.',
  '{n} tasks still wait for a task in another project.':
    '{n} görev hâlâ başka bir projedeki bir görevi bekliyor.',
  'no such scheduled job': 'böyle bir zamanlanmış iş yok',
  'Scheduled runs need Autonomous or Never ask; choose one to re-enable this job':
    'Zamanlanmış çalıştırmalar Otonom kip ya da Hiç sorma ister; bu işi yeniden etkinleştirmek için birini seçin',
  "Docker Compose couldn't read {file}: {replace}.": 'Docker Compose {file} dosyasını okuyamadı: {replace}.',
  'it is a symbolic link in HEAD': "HEAD'de sembolik bağlantı",
  'it is not a file in HEAD': "HEAD'de bir dosya değil",
  'it is larger than {COMPOSE_FILE_MAX_BYTES} KB': "{COMPOSE_FILE_MAX_BYTES} KB'tan büyük",
  'it is not a text file': 'metin dosyası değil',
  'no answer within {COMPOSE_CONFIG_TIMEOUT_MS} s': '{COMPOSE_CONFIG_TIMEOUT_MS} sn içinde yanıt yok',
  '{file} has no services.': '{file} hiç servis içermiyor.',
  "{file} fixes names that every worktree's preview would share: {list}. Remove them so compose names each stack after its own project ({project}).":
    "{file}, her worktree önizlemesinin paylaşacağı sabit adlar kullanıyor: {list}. Compose'un her projeyi kendi adıyla ({project}) adlandırması için bunları kaldırın.",
  '{file} needs a value for {name}.': '{file} dosyası {name} için bir değer istiyor.',
  '{file} needs values for {names}.': '{file} dosyası şunlar için değer istiyor: {names}.',
  'A project can have up to {max} values for its containers.':
    'Bir projenin konteynerleri için en fazla {max} değer olabilir.',
  'docker compose config failed ({reason})': 'docker compose config başarısız ({reason})',
  '"{service}" is not a service in {file}': '"{service}", {file} içinde bir servis değil',
  'memory names "{name}", which is not a service in {file}':
    'memory altındaki "{name}", {file} içinde bir servis değil',
  '"{name}" asks for {mb} MB of memory, and this Emberline allows {memoryMaxMb} MB (EMBERLINE_PREVIEW_MEMORY_MAX_MB)':
    '"{name}" {mb} MB bellek istiyor; bu Emberline en çok {memoryMaxMb} MB\'a izin veriyor (EMBERLINE_PREVIEW_MEMORY_MAX_MB)',
  'docker compose up failed ({reason}) and no other preview port is free':
    'docker compose up başarısız ({reason}) ve başka boş önizleme portu yok',
  'docker compose up failed ({reason})': 'docker compose up başarısız ({reason})',
  'the "{service}" container stopped': '"{service}" konteyneri durdu',
  '"{service}" did not answer HTTP on port {containerPort} within {round} s':
    '"{service}", {round} sn içinde {containerPort} portunda HTTP\'ye yanıt vermedi',
  'docker compose ls failed ({reason}): {detail}': 'docker compose ls başarısız ({reason}): {detail}',
  'docker compose ls failed ({reason})': 'docker compose ls başarısız ({reason})',
  'timed out after {round} s': '{round} sn sonra zaman aşımına uğradı',
  'could not run': 'çalıştırılamadı',
  'the runner image has no Docker CLI; rebuild it (make up)':
    'runner imajında Docker CLI yok; yeniden derleyin (make up)',
  'no answer from {host} within {PROBE_TIMEOUT_MS} s': '{host} {PROBE_TIMEOUT_MS} sn içinde yanıt vermedi',
  'docker version exited with {exitCode}': 'docker version {exitCode} koduyla sonlandı',
  'unexpected `docker version` output': 'beklenmeyen `docker version` çıktısı',
  'unexpected `docker compose ls` output': 'beklenmeyen `docker compose ls` çıktısı',
  'unexpected `docker ps` output': 'beklenmeyen `docker ps` çıktısı',
  'unexpected `docker system df` output': 'beklenmeyen `docker system df` çıktısı',
  'Write the address like http://192.168.1.20:11434.': 'Adresi http://192.168.1.20:11434 biçiminde yazın.',
  'The address must start with http:// or https://.': 'Adres http:// ya da https:// ile başlamalı.',
  'Leave the user name and password out of the address; a key has its own field.':
    'Kullanıcı adını ve parolayı adrese yazmayın; anahtarın kendi alanı var.',
  'Leave out everything from the ? or # in the address.': 'Adresteki ? ya da # işaretinden sonrasını silin.',
  "That is one of Emberline's own services, not a model server.":
    "Bu bir model sunucusu değil, Emberline'ın kendi servislerinden biri.",
  'That address belongs to a cloud provider or to no single machine, not to a model server.':
    'Bu adres bir model sunucusuna değil, bir bulut sağlayıcısına ait ya da tek bir makineye ait değil.',
  'This project uses only local models, and none is ready. Connect a server and test a model in Settings, under Local models.':
    'Bu proje yalnızca yerel modelleri kullanıyor ve hazır olan yok. Ayarlar, Yerel modeller altında bir sunucu bağlayıp bir modeli deneyin.',
  'This project uses only local models. Pick an agent with a model on your own server.':
    'Bu proje yalnızca yerel modelleri kullanıyor. Kendi sunucunuzda modeli olan bir ajan seçin.',
  'no local model is ready for it': 'bunun için hazır bir yerel model yok',
  '{model} took too long': '{model} çok uzun sürdü',
  'OpenCode exited {exitCode}': 'OpenCode {exitCode} koduyla sonlandı',
  '{model} did not answer in the form asked for': '{model} istenen biçimde yanıt vermedi',
  'Emberline does not connect to that address: it belongs to a cloud provider or to no single machine.':
    'Emberline bu adrese bağlanmaz: bir bulut sağlayıcısına ait ya da tek bir makineye ait değil.',
  'The server sends the request on to another address. Enter the address it really runs on.':
    'Sunucu isteği başka bir adrese yönlendiriyor. Gerçekten çalıştığı adresi girin.',
  'The server refuses the key. Check it and save it again.':
    'Sunucu anahtarı reddediyor. Kontrol edip yeniden kaydedin.',
  'The server asks for a key. Add it and test again.': 'Sunucu bir anahtar istiyor. Ekleyip yeniden deneyin.',
  'Something answers there, but it does not list models at {baseUrl}/v1/models. Check the port.':
    'Orada bir şey yanıt veriyor ama {baseUrl}/v1/models adresinde model listelemiyor. Portu kontrol edin.',
  'Agents run in a container, and there localhost is the container itself, not your computer. Use the address of the computer on your network, such as http://192.168.1.20:11434, and let the server listen on the network (for Ollama, OLLAMA_HOST=0.0.0.0).':
    'Ajanlar bir konteynerde çalışır; orada localhost sizin bilgisayarınız değil, konteynerin kendisidir. Bilgisayarın ağınızdaki adresini kullanın (örneğin http://192.168.1.20:11434) ve sunucunun ağı dinlemesini sağlayın (Ollama için OLLAMA_HOST=0.0.0.0).',
  'That name is not known where the agents run. Use the IP address of the computer instead.':
    'Bu ad ajanların çalıştığı yerde bilinmiyor. Bunun yerine bilgisayarın IP adresini kullanın.',
  'The computer answers, but nothing listens on that port. Start the server, check the port, and let it listen on the network, not only on its own localhost.':
    "Bilgisayar yanıt veriyor ama o portu dinleyen bir şey yok. Sunucuyu başlatın, portu kontrol edin ve yalnızca kendi localhost'unu değil ağı dinlemesini sağlayın.",
  'The certificate of the server is not trusted where the agents run. Add the authority that signed it in Settings, under Certificates.':
    "Sunucunun sertifikasına ajanların çalıştığı yerde güvenilmiyor. Onu imzalayan kurumun sertifikasını Ayarlar'da, Sertifikalar altında ekleyin.",
  'The certificate of {host} is not trusted. Add the authority that signed it in Settings, under Certificates.':
    "{host} sunucusunun sertifikasına güvenilmiyor. Onu imzalayan kurumun sertifikasını Ayarlar'da, Sertifikalar altında ekleyin.",
  'This holds a private key. Add only the certificate.':
    'Bunun içinde özel bir anahtar var. Yalnızca sertifikayı ekleyin.',
  'There is no certificate in this text.': 'Bu metinde sertifika yok.',
  'Emberline cannot read this certificate.': 'Emberline bu sertifikayı okuyamıyor.',
  "{name} is a server's certificate. Add the certificate of the authority that signed it: {issuer}":
    '{name} bir sunucunun sertifikası. Onu imzalayan kurumun sertifikasını ekleyin: {issuer}',
  'The server does not answer. Check that the computer is on, that the address is right and that a firewall lets the port through.':
    'Sunucu yanıt vermiyor. Bilgisayarın açık, adresin doğru ve güvenlik duvarının porta izin verdiğinden emin olun.',
  '{name} did not call a tool when asked to, so it cannot edit files. Agents are not offered it, except Aider, which needs no tools.{hint}':
    '{name}, istendiğinde araç çağırmadı, bu yüzden dosya düzenleyemez. Araçlara ihtiyaç duymayan Aider dışında ajanlara sunulmaz.{hint}',
  ' Set OLLAMA_CONTEXT_LENGTH=65536 on the server and restart it.':
    ' Sunucuda OLLAMA_CONTEXT_LENGTH=65536 ayarlayıp yeniden başlatın.',
  ' Load it with a longer context.': ' Daha uzun bir bağlamla yükleyin.',
  '{name} works with {round}k tokens of context. Below 64k an agent forgets its task while it works.{hint}':
    "{name}, {round}k token bağlamla çalışıyor. 64k'nın altında bir ajan çalışırken görevini unutur.{hint}",
  ' The server said: {text}': ' Sunucunun yanıtı: {text}',
  'no such model server': 'böyle bir model sunucusu yok',
  'Runs still use this server. Stop them or move them to another agent first.':
    'Bu sunucuyu hâlâ kullanan çalıştırmalar var. Önce onları durdurun ya da başka bir ajana taşıyın.',
  'that server has no such model': 'bu sunucuda böyle bir model yok',
  'The server answers but has no model yet. Download one there, then test again.':
    'Sunucu yanıt veriyor ama henüz modeli yok. Orada bir tane indirip yeniden deneyin.',
  'Runs on your own server.': 'Kendi sunucunuzda çalışır.',
  'the runner (ptyd) is not reachable': "runner'a (ptyd) ulaşılamıyor",
  'Security update required: update the runner image. This Emberline needs the runner image of the same release, and until it is updated it starts no agent and runs no command in the runner. From source, run `make up`; with the published images, `docker compose pull && docker compose up -d`.':
    "Güvenlik güncellemesi gerekiyor: runner imajını güncelleyin. Bu Emberline aynı sürümün runner imajını ister; güncellenene kadar runner'da ajan başlatmaz ve komut çalıştırmaz. Kaynaktan `make up`, yayımlanmış imajlarla `docker compose pull && docker compose up -d` çalıştırın.",
  "Runner not secured: the runner's service does not run apart from the coding agents, so an agent could reach it, and Emberline starts no agent and runs no command in the runner. Restart the runner (`make up`, or `docker compose up -d`) and see why in its log (`docker compose logs runner`).":
    "Runner güvenli değil: runner'ın servisi kodlama ajanlarından ayrı çalışmıyor, yani bir ajan ona ulaşabilir; bu yüzden Emberline runner'da ajan başlatmaz ve komut çalıştırmaz. Runner'ı yeniden başlatın (`make up` ya da `docker compose up -d`) ve nedenine günlüğünden bakın (`docker compose logs runner`).",
  'The runner has not answered for a while. See why with `docker compose logs runner`. A runner started as another user (`user:` in the compose file) stops at once, and its log says so: remove `user:` and start it again.':
    'Runner bir süredir yanıt vermiyor. Nedenine `docker compose logs runner` ile bakın. Başka bir kullanıcıyla başlatılan runner (compose dosyasındaki `user:`) hemen durur ve günlüğü bunu söyler: `user:` satırını kaldırıp yeniden başlatın.',
  'Update the compose file: the `ops` service is missing. Emberline runs its own commands (git, merges, the Docker CLI) in it, and until it answers Emberline starts no agent and runs no command. See the upgrade notes: {UPGRADE_NOTES_URL}':
    'Compose dosyasını güncelleyin: `ops` servisi eksik. Emberline kendi komutlarını (git, birleştirmeler, Docker CLI) onda çalıştırır; o yanıt verene kadar ajan başlatmaz ve komut çalıştırmaz. Yükseltme notlarına bakın: {UPGRADE_NOTES_URL}',
  'internal server error': 'sunucuda iç hata',
  'Product & Planning': 'Ürün ve planlama',
  'Refine PROJECT.md & define acceptance criteria for next milestone':
    "PROJECT.md'yi geliştir ve sonraki kilometre taşı için kabul ölçütlerini belirle",
  'Architecture & Module Design': 'Mimari ve modül tasarımı',
  'Design module boundaries & core interfaces': 'Modül sınırlarını ve temel arayüzleri tasarla',
  Engineering: 'Mühendislik',
  'Implement [feature name] with tests': '[özellik adı] özelliğini testleriyle geliştir',
  'Fix [symptom / bug description]': '[belirti / hata açıklaması] hatasını düzelt',
  'Design & Frontend': 'Tasarım ve arayüz',
  'Polish UI layout, empty states & interactions':
    'Arayüz düzenini, boş durumları ve etkileşimleri iyileştir',
  'Database Schema & Migration': 'Veritabanı şeması ve geçiş',
  'Data Layer': 'Veri katmanı',
  'Design schema & migration for [entity/domain]': '[varlık/alan] için şema ve geçiş tasarla',
  'Quality Assurance': 'Kalite güvencesi',
  'Expand test coverage & verify critical flows': 'Test kapsamını genişlet ve kritik akışları doğrula',
  'Security Audit & Hardening': 'Güvenlik denetimi ve sıkılaştırma',
  'Audit auth, input validation & secret handling':
    'Kimlik doğrulamayı, girdi doğrulamasını ve gizli bilgilerin kullanımını denetle',
  'Browser daemon HTTP {statusCode}: {raw}': 'Tarayıcı servisi HTTP {statusCode}: {raw}',
  'Browser daemon request timed out': 'Tarayıcı servisine yapılan istek zaman aşımına uğradı',
  '{label} worked again; the heal was not started.': '{label} yeniden çalıştı; düzeltme başlatılmadı.',
  "{label}'s worktree has uncommitted changes or an unfinished git operation.":
    "{label} worktree'sinde commit edilmemiş değişiklikler ya da bitmemiş bir git işlemi var.",
  "{label}'s worktree is not on a branch.": "{label} worktree'si bir dalda değil.",
  'Could not start the heal of {label}: {message}': '{label} için düzeltme başlatılamadı: {message}',
  'Could not merge {mainBranch} into {branch}: {message}':
    '{mainBranch}, {branch} ile birleştirilemedi: {message}',
  'Not additive: {sort}.': 'Eklemeli değil: {sort}.',
  '{label} worked again during the heal.': '{label} düzeltme sırasında yeniden çalıştı.',
  'Conflicts remained in the index after resolving them.': "Çözüldükten sonra index'te çakışmalar kaldı.",
  "{label} worked again during the heal's checks.":
    '{label} düzeltmenin kontrolleri sırasında yeniden çalıştı.',
  'Nothing checked {branch} merged with {mainBranch} ({reason}); the heal was undone.':
    '{mainBranch} ile birleştirilmiş {branch} hiçbir şeyle kontrol edilmedi ({reason}); düzeltme geri alındı.',
  'The checks failed on {branch} merged with {mainBranch}.':
    '{mainBranch} ile birleştirilmiş {branch} üzerinde kontroller başarısız oldu.',
  'The heal of {label} failed: {message}': '{label} düzeltmesi başarısız oldu: {message}',
  '{message} (restoring the worktree failed too: {message2})':
    "{message} (worktree'yi geri getirme de başarısız oldu: {message2})",
  'Install it with `emberline-sdk install platformio`, then verify again.':
    '`emberline-sdk install platformio` ile kurun, sonra yeniden doğrulayın.',
  'Install it with `emberline-sdk install flutter`, then verify again.':
    '`emberline-sdk install flutter` ile kurun, sonra yeniden doğrulayın.',
  'Install the JDK and Android SDK with `emberline-sdk install android`, then verify again.':
    "JDK ve Android SDK'yı `emberline-sdk install android` ile kurun, sonra yeniden doğrulayın.",
  'Rust ships with the runner image; rebuild the runner.':
    "Rust runner imajıyla gelir; runner'ı yeniden derleyin.",
  'Go ships with the runner image; rebuild the runner.':
    "Go runner imajıyla gelir; runner'ı yeniden derleyin.",
  'Could not install {manager} {version} for setup:\n{tail}':
    'Kurulum için {manager} {version} yüklenemedi:\n{tail}',
  'Setup stopped after {SETUP_TOTAL_MS} min; not run: {inlineCode}':
    'Kurulum {SETUP_TOTAL_MS} dk sonra durdu; çalıştırılmayanlar: {inlineCode}',
  'timed out after {n} min': '{n} dk sonra zaman aşımına uğradı',
  'Setup command {inlineCode} failed ({reason}); the checks were not run.\n{tail}':
    'Kurulum komutu {inlineCode} başarısız oldu ({reason}); kontroller çalıştırılmadı.\n{tail}',
  'did not finish': 'bitmedi',
  'exit {exitCode}': 'çıkış kodu {exitCode}',
  'no such run target for this project': 'bu proje için böyle bir çalıştırma hedefi yok',
  'Workspace path not found: {workspacePath}': 'Çalışma alanı yolu bulunamadı: {workspacePath}',
  'Verified workspace structure ({fileCount} files, stack: {detectedStack}).':
    'Çalışma alanı yapısı doğrulandı ({fileCount} dosya, teknoloji: {detectedStack}).',
  '`{binary}` is not installed in the runner, so `{display}` cannot run. {hint}':
    "`{binary}` runner'da kurulu değil, bu yüzden `{display}` çalışamaz. {hint}",
  'Build & verification succeeded ({detectedStack}).': 'Derleme ve doğrulama başarılı ({detectedStack}).',
  'Captured live Chromium frame from {targetUrl}': '{targetUrl} adresinden canlı Chromium karesi alındı',
  'Use the embedded Live Demo Player above or start a Playwright/Preview session.':
    'Yukarıdaki canlı demo oynatıcısını kullanın ya da bir Playwright/önizleme oturumu başlatın.',
  '{rel} is larger than {round} KB': "{rel} {round} KB'tan büyük",
  '{rel} is not committed: commit it, then review it again':
    '{rel} commit edilmemiş: commit edip yeniden gözden geçirin',
  '{rel} is a symbolic link in HEAD': "{rel} HEAD'de sembolik bağlantı",
  '{rel} is not a file in HEAD': "{rel} HEAD'de bir dosya değil",
  '{rel} is larger than {MAX_WORKTREE_YML_BYTES} KB': "{rel} {MAX_WORKTREE_YML_BYTES} KB'tan büyük",
  'the main workspace is not a git repository': 'ana çalışma alanı bir git deposu değil',
  'git could not read {ref}: {message}': "git, {ref} ref'ini okuyamadı: {message}",
  'the project folder cannot be read safely: {message}': 'proje klasörü güvenle okunamıyor: {message}',
  'the project folder does not exist (yet): wait for the clone to finish':
    'proje klasörü (henüz) yok: klonlamanın bitmesini bekleyin',
  'The folder {folder} is not there any more': '{folder} klasörü artık yok',
  '{name} is not there any more': '{name} artık yok',
  '{name} is already there': '{name} orada zaten var',
  '{name} is not a folder': '{name} bir klasör değil',
  '{name} is not a file or a folder': '{name} bir dosya ya da klasör değil',
  '{name} cannot be replaced by something inside it': '{name}, kendi içindeki bir şeyle değiştirilemez',
  'This name is too long': 'Bu ad çok uzun',
  'A name cannot contain a slash': 'Ad, eğik çizgi içeremez',
  "Git's own files (.git) can't be changed here": "Git'in kendi dosyaları (.git) burada değiştirilemez",
  'This is too much to copy here. Copy it in a terminal instead.':
    'Burada kopyalamak için çok büyük. Bunun yerine terminalde kopyalayın.',
  'The disk is almost full, so nothing was copied': 'Disk neredeyse dolu, bu yüzden hiçbir şey kopyalanmadı',
  'This change can no longer be undone': 'Bu değişiklik artık geri alınamaz',
  'These files are not there any more': 'Bu dosyalar artık yok',
  'A folder cannot go into itself': 'Bir klasör kendi içine konamaz',
  'They are already in this folder': 'Zaten bu klasördeler',
  'File path cannot be empty': 'Dosya yolu boş olamaz',
  'Path traversal outside workspace is forbidden': 'Çalışma alanının dışına çıkan yola izin verilmiyor',
  'Path resolves outside the workspace through a symlink':
    'Yol, bir sembolik bağlantı üzerinden çalışma alanının dışına çıkıyor',
  'Refusing to follow symlink: {relPath}': 'Sembolik bağlantı izlenmiyor: {relPath}',
  'File not found: {relPath}': 'Dosya bulunamadı: {relPath}',
  'Cannot read directory as file: {relPath}': 'Klasör dosya gibi okunamaz: {relPath}',
  'Attach at most {maxFiles} files.': 'En çok {maxFiles} dosya ekleyin.',
  'The files add up to more than {maxTotalBytes} MB.': "Dosyaların toplamı {maxTotalBytes} MB'tan fazla.",
  '{name} is not a {checked} file.': '{name} bir {checked} dosyası değil.',
  'Emberline is stopping, so this merge (which was waiting for a release to finish) was not made. Merge again once Emberline is back.':
    'Emberline kapanıyor, bu yüzden bir sürümün bitmesini bekleyen bu birleştirme yapılmadı. Emberline geri gelince yeniden birleştirin.',
  '{label} was set aside by Match origin: its work is based on the old history, so it is not merged. Move the ticket on without merging, or start it again.':
    '{label} "Origin ile eşitle" ile kenara ayrıldı: işi eski geçmişe dayanıyor, bu yüzden birleştirilmiyor. Görevi birleştirmeden ilerletin ya da yeniden başlatın.',
  'A release is running on main; merge once it finishes.':
    'main üzerinde bir sürüm çalışıyor; bitince birleştirin.',
  "the run's worktree is gone and its work isn't in main":
    "çalıştırmanın worktree'si yok ve işi main'de değil",
  '{label} is already merged into the main workspace (its worktree is gone).':
    "{label} ana çalışma alanıyla zaten birleştirilmiş (worktree'si yok).",
  'Cannot merge {label}: the project is not a git repository.':
    '{label} birleştirilemiyor: proje bir git deposu değil.',
  'is not on a branch': 'bir dalda değil',
  "Could not merge {label}: the main workspace is on {branch}, but the factory's working branch is {working}. Switch back on the Git page (or check out {working2}) and merge again.":
    '{label} birleştirilemedi: ana çalışma alanı fabrikanın çalışma dalı olan {working} dalında değil, {branch} dalında. Git sayfasında geri geçip (ya da {working} dalını checkout edip) yeniden birleştirin.',
  "Could not merge {label}: the main workspace is not on a branch, but the factory's working branch is {working}. Switch back on the Git page (or check out {working2}) and merge again.":
    '{label} birleştirilemedi: ana çalışma alanı fabrikanın çalışma dalı olan {working} dalında değil, hiçbir dalda da değil. Git sayfasında geri geçip (ya da {working} dalını checkout edip) yeniden birleştirin.',
  'Could not merge {label}: a git merge --autostash in its worktree is not finished. Finish it with git commit (or end it with git merge --abort), then merge again.':
    "{label} birleştirilemedi: worktree'sindeki bir git merge --autostash bitmemiş. git commit ile bitirin (ya da git merge --abort ile sonlandırın), sonra yeniden birleştirin.",
  '{label} is already merged into the main workspace.': '{label} ana çalışma alanıyla zaten birleştirilmiş.',
  'Could not merge {label}: its branch moved while it was being merged. Merge it again.':
    '{label} birleştirilemedi: birleştirilirken dalı değişti. Yeniden birleştirin.',
  'conflicts in {conflicts}, …': 'çakışan dosyalar: {conflicts}, …',
  'conflicts in {conflicts}': 'çakışan dosyalar: {conflicts}',
  'git merge failed': 'git merge başarısız oldu',
  'Could not merge {label}: a merge in the main workspace is not finished. Finish it there with git commit (or end it with git merge --abort), then merge again.':
    '{label} birleştirilemedi: ana çalışma alanında yarım kalmış bir birleştirme var. Orada git commit ile bitirin (ya da git merge --abort ile sonlandırın), sonra yeniden birleştirin.',
  'Could not merge {label} into the main workspace ({detail}), and undoing it failed: a half-finished merge may be left there. End it with git merge --abort before you merge again.':
    '{label} ana çalışma alanıyla birleştirilemedi ({detail}) ve geri de alınamadı: orada yarım kalmış bir birleştirme olabilir. Yeniden birleştirmeden önce git merge --abort ile sonlandırın.',
  'Could not merge {label} into the main workspace ({detail}); it was left unchanged.':
    '{label} ana çalışma alanıyla birleştirilemedi ({detail}); çalışma alanı değiştirilmedi.',
  'Merged {count} changed files from {label} ({branch}) into the main workspace (commit {commitSha}).':
    '{label} ({branch}) içinden {count} değişen dosya ana çalışma alanıyla birleştirildi (commit {commitSha}).',
  'Merged {count} changed files from {label} ({branch}) into the main workspace.':
    '{label} ({branch}) içinden {count} değişen dosya ana çalışma alanıyla birleştirildi.',
  '"{folder}" is not a folder that can be imported': '"{folder}" içe aktarılabilecek bir klasör değil',
  'no folder "{folder}" in the workspaces directory': 'workspaces dizininde "{folder}" klasörü yok',
  '"{folder}" is not a folder (links are not imported)':
    '"{folder}" bir klasör değil (bağlantılar içe aktarılmaz)',
  '"{folder}" is reached through a link': '"{folder}" klasörüne bir bağlantı üzerinden ulaşılıyor',
  'initialise git first: run `git init` and make a first commit in it, then import it':
    "önce git'i hazırlayın: klasörde `git init` çalıştırıp ilk commit'i yapın, sonra içe aktarın",
  'the folder is not a git repository; {hint}': 'klasör bir git deposu değil; {hint}',
  'the repository has no commit yet; {hint}': 'depoda henüz commit yok; {hint}',
  'the repository is still being cloned': 'depo hâlâ klonlanıyor',
  'the runner (ptyd) is not reachable, so the clone status is unknown':
    "runner'a (ptyd) ulaşılamıyor, bu yüzden klonlama durumu bilinmiyor",
  'No clone terminal for this project, and its folder has no commit.':
    'Bu projenin klonlama terminali yok ve klasöründe commit yok.',
  'The repository has no commit yet, so there is nothing to import.':
    'Depoda henüz commit yok, bu yüzden içe aktarılacak bir şey yok.',
  'The repository has no branch "{missing}".': 'Depoda "{missing}" dalı yok.',
  "{what} Try again with a branch that exists, or leave Default branch empty to use the repository's default branch.":
    '{what} Var olan bir dalla yeniden deneyin ya da deponun varsayılan dalını kullanmak için Varsayılan dal alanını boş bırakın.',
  '{value} already exists in the repository; Emberline never overwrites it':
    '{value} depoda zaten var; Emberline asla üzerine yazmaz',
  'the generated .emberline/worktree.yml is not valid: {errors}':
    'oluşturulan .emberline/worktree.yml geçerli değil: {errors}',
  'the repository has no .emberline/worktree.yml to approve':
    'depoda onaylanacak bir .emberline/worktree.yml yok',
  '.emberline/worktree.yml is not committed in HEAD; commit it, then review it again':
    ".emberline/worktree.yml HEAD'de commit edilmemiş; commit edip yeniden gözden geçirin",
  '.emberline/worktree.yml cannot be approved: {errors}': '.emberline/worktree.yml onaylanamıyor: {errors}',
  '.emberline/worktree.yml changed since you reviewed it; review it again':
    '.emberline/worktree.yml siz gözden geçirdikten sonra değişti; yeniden gözden geçirin',
  '.emberline/worktree.yml is not valid: {errors}': '.emberline/worktree.yml geçerli değil: {errors}',
  '{rel} already exists in the repository; Emberline never overwrites it':
    '{rel} depoda zaten var; Emberline asla üzerine yazmaz',
  'cannot write into the repository safely: {message}': 'depoya güvenle yazılamıyor: {message}',
  '.emberline exists in the repository and is not a folder': '.emberline depoda var ama bir klasör değil',
  'the repository has no branch checked out; check one out, then adopt again':
    'depoda checkout edilmiş dal yok; bir dalı checkout edip yeniden içe aktarın',
  'choices.{dimension}: "{choice}" is not a {dimension2} option':
    'choices.{dimension}: "{choice}" bir {dimension} seçeneği değil',
  'choices.{dimension}: "{choice}" does not apply to {appType} projects':
    'choices.{dimension}: "{choice}", {appType} projelerine uygun değil',
  'The deploy target is Docker Compose: previewing the container needs the Docker engine, which is on by default (EMBERLINE_DOCKER_ENGINE=0 turns it off). Until it answers, the preview runs the dev command.':
    'Dağıtım hedefi Docker Compose: konteyneri önizlemek için varsayılan olarak açık olan Docker motoru gerekir (EMBERLINE_DOCKER_ENGINE=0 kapatır). O yanıt verene kadar önizleme geliştirme komutunu çalıştırır.',
  'The deploy target is Docker Compose: previewing the container needs the Docker engine, so the preview runs the dev command. {message}':
    'Dağıtım hedefi Docker Compose: konteyneri önizlemek için Docker motoru gerekir, bu yüzden önizleme geliştirme komutunu çalıştırır. {message}',
  'unknown preset "{presetId}"': 'bilinmeyen hazır ayar "{presetId}"',
  'vision: describe the project in at least {VISION_MIN_LENGTH} characters; the agent picks the open stack choices from it':
    'vizyon: projeyi en az {VISION_MIN_LENGTH} karakterle anlatın; ajan açık teknoloji seçimlerini ondan yapar',
  '{personaLabel} → next in its chain': '{personaLabel} → zincirindeki sıradaki',
  'Default agent → Antigravity (the only provider left on)':
    'Varsayılan ajan → Antigravity (açık kalan tek sağlayıcı)',
  'Default agent → {providerName}': 'Varsayılan ajan → {providerName}',
  '{agent} reported an error': '{agent} bir hata bildirdi',
  '{model} returned no valid structured review': '{model} geçerli bir yapılandırılmış inceleme döndürmedi',
  '{reviewer} has no non-interactive review mode': '{reviewer} etkileşimsiz inceleme kipine sahip değil',
  '{reviewer} returned no valid structured review':
    '{reviewer} geçerli bir yapılandırılmış inceleme döndürmedi',
  'Milestone not found': 'Kilometre taşı bulunamadı',
  'Roadmap item not found': 'Plan maddesi bulunamadı',
  'Claude OAuth Active': 'Claude OAuth etkin',
  'Anthropic API Key': 'Anthropic API anahtarı',
  'OAuth Login or API Key': 'OAuth oturumu ya da API anahtarı',
  'Google Account OAuth': 'Google hesabı OAuth',
  'Google OAuth (No Key Needed)': 'Google OAuth (anahtar gerekmez)',
  'ChatGPT OAuth or API Key': 'ChatGPT OAuth ya da API anahtarı',
  'Uses Provider API Keys': 'Sağlayıcı API anahtarlarını kullanır',
  'Uses your local models': 'Yerel modellerinizi kullanır',
  'Google does not support using an Antigravity consumer login inside third-party tools and has suspended accounts for it. Acknowledge this risk in Settings before enabling Antigravity.':
    "Google, Antigravity tüketici oturumunun üçüncü taraf araçlarda kullanılmasını desteklemiyor ve bu nedenle hesapları askıya aldı. Antigravity'yi etkinleştirmeden önce Ayarlar'da bu riski kabul edin.",
  '{model} is not a {shortLabel} model Emberline knows. Add it in Settings → Agents, or pick one of: {ids}.':
    "{model}, Emberline'ın bildiği bir {shortLabel} modeli değil. Ayarlar → Ajanlar'da ekleyin ya da şunlardan birini seçin: {ids}.",
  'Secret Guard: Hardcoded {name} detected.': 'Gizli bilgi koruması: koda yazılmış {name} bulundu.',
  'Secret Guard: Hardcoded credential assigned to `{keyName}`.':
    'Gizli bilgi koruması: `{keyName}` için koda yazılmış kimlik bilgisi.',
  'Replace the hardcoded string on `{keyName}` with `process.env.{toUpperCase}` and document a placeholder in `.env.example`.':
    '`{keyName}` üzerindeki koda yazılmış metni `process.env.{toUpperCase}` ile değiştirin ve `.env.example` içinde bir yer tutucu belgeleyin.',
  'Secret Guard: Forbidden credential or environment file `{relFile}` present in workspace diff.':
    'Gizli bilgi koruması: çalışma alanı farkında yasak kimlik bilgisi ya da ortam dosyası `{relFile}` var.',
  'Delete or untrack `{relFile}`, add it to `.gitignore`, and commit only safe placeholders in `.env.example`.':
    "`{relFile}` dosyasını silin ya da izlemeden çıkarın, `.gitignore`'a ekleyin ve `.env.example` içine yalnızca güvenli yer tutucular commit edin.",
  'Type safety bypassed with `any`.': '`any` ile tip güvenliği atlanmış.',
  'Replace `any` with an explicit interface, generic type, `unknown` + type guard, or Zod schema.':
    '`any` yerine açık bir arayüz, generic tip, `unknown` + tip koruması ya da Zod şeması kullanın.',
  'Compiler or linter check suppressed via directive.':
    'Derleyici ya da linter kontrolü bir yönergeyle susturulmuş.',
  'Remove `@ts-ignore` / `eslint-disable` and fix the underlying type or lint mismatch.':
    '`@ts-ignore` / `eslint-disable` satırını kaldırıp alttaki tip ya da lint sorununu düzeltin.',
  'Unfinished placeholder or TODO/FIXME stub left in code.':
    'Kodda bitmemiş yer tutucu ya da TODO/FIXME bırakılmış.',
  'Implement the complete logic now and remove all TODO/placeholder markers.':
    'Mantığın tamamını şimdi yazın ve tüm TODO/yer tutucu işaretlerini kaldırın.',
  'Skipped or unimplemented test committed.': 'Atlanan ya da yazılmamış test commit edilmiş.',
  'Enable the test and assert real behavior instead of skipping it.':
    'Testi atlamak yerine etkinleştirin ve gerçek davranışı doğrulayın.',
  'Leftover `debugger` statement in production code.': 'Üretim kodunda unutulmuş `debugger` ifadesi.',
  'Remove the `debugger` statement.': '`debugger` ifadesini kaldırın.',
  'Leftover `console.log(...)` statement in source module.':
    'Kaynak modülde unutulmuş `console.log(...)` ifadesi.',
  'Remove debug `console.log` calls or use structured application state/logging.':
    'Hata ayıklama amaçlı `console.log` çağrılarını kaldırın ya da yapılandırılmış uygulama durumu/günlüğü kullanın.',
  'Generic AI purple/indigo-to-pink gradient cliché detected.':
    'Sıradan yapay zekâ işi mor/çivit-pembe renk geçişi bulundu.',
  'Replace generic AI gradients with intentional project design tokens (`var(--...)`) and cohesive surface hierarchy.':
    'Sıradan yapay zekâ renk geçişleri yerine projenin tasarım değişkenlerini (`var(--...)`) ve tutarlı bir yüzey hiyerarşisi kullanın.',
  'Decorative ASCII banner comment adds visual noise.': 'Süslü ASCII başlık yorumu görsel gürültü yaratıyor.',
  'Use concise section comments or modular files instead of ASCII art dividers.':
    'ASCII süslemeler yerine kısa bölüm yorumları ya da modüler dosyalar kullanın.',
  'Monolithic file bloat: `{relFile}` has grown to {lineCount} lines.':
    'Aşırı büyümüş dosya: `{relFile}` {lineCount} satıra ulaştı.',
  'Keep modules focused (< 450 lines) by extracting cohesive sub-components or domain helpers.':
    'Bütünlüklü alt bileşenleri ya da yardımcıları ayırarak modülleri odaklı tutun (< 450 satır).',
  'no other provider is available': 'kullanılabilecek başka sağlayıcı yok',
  'a local model': 'yerel bir model',
  'Deterministic audit passed (Grade {grade}, {score}/100, {filesAudited} file(s)).':
    'Kural tabanlı denetim geçti (Not {grade}, {score}/100, {filesAudited} dosya).',
  'Deterministic audit flagged {errorCount} blocking error(s) and {warningCount} warning(s) (Grade {grade}, {score}/100).':
    'Kural tabanlı denetim {errorCount} engelleyici hata ve {warningCount} uyarı buldu (Not {grade}, {score}/100).',
  '[Review by {reviewer} on your own server]': '[Kendi sunucunuzdaki {reviewer} incelemesi]',
  '{message} Rival review by {reviewer} did not run: {reason}.':
    '{message} {reviewer} incelemesi çalışmadı: {reason}.',
  'Empty Workspace': 'Boş çalışma alanı',
  'GitHub OAuth Active': 'GitHub OAuth etkin',
  'GitHub OAuth Login': 'GitHub OAuth oturumu',
  'Multi-Layer / Monorepo': 'Çok katmanlı / monorepo',
  'Frontend / Web UI': 'Ön yüz / web arayüzü',
  'Backend / Service': 'Arka uç / servis',
  'Database / Schema': 'Veritabanı / şema',
  'Desktop / Mobile Native': 'Masaüstü / mobil yerel',
  'Embedded / Hardware Firmware': 'Gömülü / donanım yazılımı',
  'CLI / System Automation': 'CLI / sistem otomasyonu',
  'Docker / Containers': 'Docker / konteynerler',
  'Polyglot / Custom': 'Çok dilli / özel',
  'Main Workspace ({slug})': 'Ana çalışma alanı ({slug})',
  'Run {shortId}': 'Çalıştırma {shortId}',
  'The account for {host} has no token. Enter the token again in Settings → Git accounts.':
    "{host} hesabının token'ı yok. Token'ı Ayarlar → Git hesapları'nda yeniden girin.",
  'Check the account for {serverHost} in Settings → Git accounts first.':
    "Önce Ayarlar → Git hesapları'nda {serverHost} hesabını kontrol edin.",
  'The forge refused this token.': "Git sunucusu bu token'ı reddetti.",
  'This account comes from EMBERLINE_FORGE_TOKEN; change it in the environment.':
    "Bu hesap EMBERLINE_FORGE_TOKEN'dan geliyor; ortam değişkeninden değiştirin.",
  '{host} is limiting requests right now. Try again in a few minutes.':
    '{host} şu anda istekleri sınırlıyor. Birkaç dakika sonra yeniden deneyin.',
  'no such forge account': 'böyle bir git hesabı yok',
  "Enter the server's web address, such as https://gitea.example.com.":
    'Sunucunun web adresini girin (örneğin https://gitea.example.com).',
  'This server uses plain http://. Confirm that the token may be sent to it unencrypted.':
    "Bu sunucu düz http:// kullanıyor. Token'ın ona şifrelenmeden gönderilebileceğini onaylayın.",
  'An account for {host} already exists.': '{host} için zaten bir hesap var.',
  'A repository named {name} already exists for {owner}.':
    '{owner} hesabında {name} adlı bir depo zaten var.',
  'The forge could not create the repository (HTTP {status}){message}.':
    'Git sunucusu depoyu oluşturamadı (HTTP {status}){message}.',
  'The forge did not let this token create a repository under {owner}. {hint}':
    "Git sunucusu bu token'ın {owner} altında depo oluşturmasına izin vermedi. {hint}",
  '{host} did not answer like a {value} server. Check the server URL.':
    '{host}, bir {value} sunucusu gibi yanıt vermedi. Sunucu adresini kontrol edin.',
  '{host} sent the check to another address. Check the server URL.':
    '{host} kontrolü başka bir adrese yönlendirdi. Sunucu adresini kontrol edin.',
  "Couldn't check the token with {host}: {error}": 'Token {host} ile kontrol edilemedi: {error}',
  "Couldn't check the token with {host}: the forge answered {status}.":
    'Token {host} ile kontrol edilemedi: git sunucusu {status} yanıtını verdi.',
  'issue sync is not enabled for this project': 'bu projede issue eşitleme etkin değil',
  'forge sync is paused until {pausedUntil}':
    'git sunucusuyla eşitleme {pausedUntil} zamanına kadar duraklatıldı',
  '{remaining} forge requests left': '{remaining} git sunucusu isteği kaldı',
  'few forge requests left': 'az sayıda git sunucusu isteği kaldı',
  'issue sync has no repository pinned; turn issue sync off and on again to pin origin':
    "issue eşitlemeye bağlı depo yok; origin'i bağlamak için issue eşitlemeyi kapatıp yeniden açın",
  'origin now names {provider} {repoPath}, but issue sync was enabled for {provider2} {repoPath2}; turn issue sync off and on again to sync the new repository':
    'origin artık {provider} {repoPath} deposunu gösteriyor ama issue eşitleme {provider2} {repoPath2} için açılmıştı; yeni depoyu eşitlemek için issue eşitlemeyi kapatıp yeniden açın',
  "the project's repository is no longer the one the issue of {key} is in":
    "projenin deposu artık {key} issue'sunun bulunduğu depo değil",
  'the forge token needs issue read/write access': "git token'ı issue okuma/yazma izni istiyor",
  'the forge did not answer within {FORGE_FETCH_TIMEOUT_MS} seconds':
    'git sunucusu {FORGE_FETCH_TIMEOUT_MS} saniye içinde yanıt vermedi',
  'the forge redirected without a Location; check Settings → Git accounts':
    "git sunucusu adres vermeden yönlendirdi; Ayarlar → Git hesapları'nı kontrol edin",
  'the forge redirected to {location} — has the repository moved? update the remote, or check Settings → Git accounts':
    "git sunucusu {location} adresine yönlendirdi — depo taşındı mı? uzak depo adresini güncelleyin ya da Ayarlar → Git hesapları'nı kontrol edin",
  'could not reach the forge{cause}': 'git sunucusuna ulaşılamadı{cause}',
  'forge rate limit reached; retry after {toISOString}: {detail}':
    'git sunucusunun istek sınırına ulaşıldı; {toISOString} sonrasında yeniden deneyin: {detail}',
  'forge rate limit reached; retry after {toISOString}':
    'git sunucusunun istek sınırına ulaşıldı; {toISOString} sonrasında yeniden deneyin',
  '#{number} is a pull request, not an issue': '#{number} bir issue değil, pull request',
  'issue not found on the forge': 'issue git sunucusunda bulunamadı',
  '{name} issues request failed ({status}){hint} {text}':
    '{name} issue isteği başarısız oldu ({status}){hint} {text}',
  'Add a forge account for {host} in Settings → Git accounts.':
    "Ayarlar → Git hesapları'nda {host} için bir git hesabı ekleyin.",
  'unable to parse forge remote URL: {display}': 'uzak depo adresi çözümlenemedi: {display}',
  'git remote "origin" is not configured for this project; add a remote or set its repository URL':
    'bu projede "origin" uzak deposu ayarlı değil; bir uzak depo ekleyin ya da depo adresini girin',
  "unable to parse the project's repository URL: {display}": 'projenin depo adresi çözümlenemedi: {display}',
  'origin points at a different repository than the project':
    'origin projeninkinden başka bir depoyu gösteriyor',
  '{label} release failed ({status}): {text}': '{label} sürümü oluşturulamadı ({status}): {text}',
  '{label} release lookup failed ({status}): {text}': '{label} sürümü sorgulanamadı ({status}): {text}',
  'no such run': 'böyle bir çalıştırma yok',
  'run does not have an isolated git branch': 'çalıştırmanın kendine ait bir git dalı yok',
  'git remote "origin" is not configured for this repository': 'bu depoda "origin" uzak deposu ayarlı değil',
  'GitHub PR creation failed ({status}): {text}': 'GitHub PR oluşturulamadı ({status}): {text}',
  'GitLab MR creation failed ({status}): {text}': 'GitLab MR oluşturulamadı ({status}): {text}',
  'Gitea PR creation failed ({status}): {text}': 'Gitea PR oluşturulamadı ({status}): {text}',
  'refusing to run git: repository config sets keys Emberline does not allow ({keys})':
    "git çalıştırılmadı: depo yapılandırması Emberline'ın izin vermediği anahtarlar içeriyor ({keys})",
  'This git operation ran out of time; Emberline stopped it.':
    'Bu git işleminin süresi doldu; Emberline durdurdu.',
  'git failed': 'git başarısız oldu',
  'Emberline uses this account only for repositories under {serverUrl}.':
    'Emberline bu hesabı yalnızca {serverUrl} altındaki depolar için kullanır.',
  'Emberline uses an SSH key only for an ssh address.':
    'Emberline SSH anahtarını yalnızca ssh adresleri için kullanır.',
  'No such git operation (it ended or expired).': 'Böyle bir git işlemi yok (bitmiş ya da süresi dolmuş).',
  'This git operation moved more than {sizeText}; Emberline stopped it.':
    'Bu git işlemi {sizeText} üzerinde veri taşıdı; Emberline durdurdu.',
  'This git operation may only use {service}.': 'Bu git işlemi yalnızca {service} kullanabilir.',
  'This is not a git request.': 'Bu bir git isteği değil.',
  'Too many requests for one git operation.': 'Tek bir git işlemi için çok fazla istek.',
  'This push was already sent.': 'Bu push zaten gönderildi.',
  'The push request could not be read.': 'Push isteği okunamadı.',
  "The forge refused the account's token for {host}.": "Git sunucusu {host} hesabının token'ını reddetti.",
  '{host} has no repository at {pathname} that this account can see.':
    '{host} üzerinde bu hesabın görebildiği {pathname} deposu yok.',
  'Emberline could not open its SSH key (the secrets key changed). {message}':
    'Emberline SSH anahtarını açamadı (gizli bilgi anahtarı değişmiş). {message}',
  'The SSH key was replaced while this git operation was starting; run it again.':
    'Bu git işlemi başlarken SSH anahtarı değiştirildi; yeniden çalıştırın.',
  'Settings → Git accounts': 'Ayarlar → Git hesapları',
  "this project's settings": 'bu projenin ayarları',
  "Emberline does not know the host key of {where} ({keyType} {fingerprint}). Trust it only if it is the one the server's admin publishes.":
    'Emberline {where} sunucusunun anahtarını tanımıyor ({keyType} {fingerprint}). Yalnızca sunucu yöneticisinin yayımladığıyla aynıysa güvenin.',
  "The host key of {where} is not the one Emberline knows ({keyType} {fingerprint} offered), so Emberline did not connect. If the server's key really changed, remove the stored key in Settings → Git accounts.":
    "{where} sunucusunun anahtarı Emberline'ın bildiği değil ({keyType} {fingerprint} sunuldu), bu yüzden Emberline bağlanmadı. Sunucunun anahtarı gerçekten değiştiyse Ayarlar → Git hesapları'ndan kayıtlı anahtarı kaldırın.",
  'A tag is only ever created through Emberline, never moved or deleted.':
    'Etiketler Emberline üzerinden yalnızca oluşturulur; asla taşınmaz ya da silinmez.',
  'Deleting a branch is not allowed through Emberline.': 'Emberline üzerinden dal silmeye izin verilmiyor.',
  'This push may only create {ref}; the forge already has it.':
    'Bu push yalnızca {ref} oluşturabilir; git sunucusunda zaten var.',
  'This push may update {ref} only from the commit Emberline checked ({oldOid}).':
    "Bu push {ref} ref'ini yalnızca Emberline'ın kontrol ettiği commit'ten ({oldOid}) güncelleyebilir.",
  'Emberline pushes and reads only a branch or a tag on the forge, not {stringify}.':
    'Emberline git sunucusunda yalnızca bir dalı ya da etiketi push eder ve okur, {stringify} değil.',
  'Emberline pushes through its git gateway only from a complete clone; this repository is shallow.':
    'Emberline yalnızca tam bir klondan push eder; bu depo sığ (shallow).',
  'The forge refused the push: {refusal}': "Git sunucusu push'u reddetti: {refusal}",
  'The server did not answer in git’s protocol.': 'Sunucu git protokolüyle yanıt vermedi.',
  'The git operation with {where} ran out of time or was stopped.':
    '{where} ile git işleminin süresi doldu ya da işlem durduruldu.',
  '{where} stopped answering.': '{where} yanıt vermeyi bıraktı.',
  "The server refused Emberline's SSH key: add the public key shown in {keyShownIn} to the repository or account.":
    "Sunucu Emberline'ın SSH anahtarını reddetti: {keyShownIn} altında gösterilen açık anahtarı depoya ya da hesaba ekleyin.",
  '{where} did not answer the ssh connection in time.': '{where} ssh bağlantısına zamanında yanıt vermedi.',
  "{where} no longer offers the host key Emberline knows for it, so Emberline did not connect. If the server's key really changed, remove the stored key in Settings → Git accounts.":
    "{where} artık Emberline'ın bildiği sunucu anahtarını sunmuyor, bu yüzden Emberline bağlanmadı. Sunucunun anahtarı gerçekten değiştiyse Ayarlar → Git hesapları'ndan kayıtlı anahtarı kaldırın.",
  'The ssh connection to {where} failed.': '{where} ile ssh bağlantısı başarısız oldu.',
  'Emberline could not check the host key of {where}.':
    'Emberline {where} sunucusunun anahtarını kontrol edemedi.',
  '{where} closed the connection.': '{where} bağlantıyı kapattı.',
  'Emberline could not read its SSH key.': 'Emberline SSH anahtarını okuyamadı.',
  "{where} has no repository at {path} that Emberline's SSH key can reach.":
    "{where} üzerinde Emberline'ın SSH anahtarının ulaşabildiği {path} deposu yok.",
  'The connection to {where} dropped.': '{where} bağlantısı koptu.',
  'git on {where} stopped ({signal}).': '{where} üzerindeki git durdu ({signal}).',
  'Emberline reaches a repository over ssh only at an ssh address.':
    'Emberline bir depoya ssh ile yalnızca ssh adresinden ulaşır.',
  'The git request could not be read.': 'Git isteği okunamadı.',
  'The git operation with {host} ran out of time or was stopped.':
    '{host} ile git işleminin süresi doldu ya da işlem durduruldu.',
  '{host} did not answer within {value} s.': '{host} {value} saniye içinde yanıt vermedi.',
  'The Git server did not answer in time.': 'Git sunucusu zamanında yanıt vermedi.',
  'Another Git operation or a merge of this project is still running. Try again when it has ended.':
    'Bu projede başka bir Git işlemi ya da birleştirme hâlâ sürüyor. Bitince yeniden deneyin.',
  'A push of this project is already running.': 'Bu projede zaten bir push sürüyor.',
  "Waiting for this project's other Git operation to end…":
    'Bu projenin diğer Git işleminin bitmesi bekleniyor…',
  "origin's {branch} is at {oid}.": "origin'deki {branch} şu an {oid} commit'inde.",
  'origin has no {branch} yet.': "origin'de henüz {branch} yok.",
  "origin's {branch} has everything already.": "origin'deki {branch} zaten güncel.",
  'Sent {size} MB of about {whole} MB ({percent}%), {speed} MB/s':
    'Yaklaşık {whole} MB içinden {size} MB gönderildi (%{percent}), {speed} MB/sn',
  'Sent {size} MB, {speed} MB/s': '{size} MB gönderildi, {speed} MB/sn',
  'Sending about {size} MB, {seconds} s so far':
    'Yaklaşık {size} MB gönderiliyor, {seconds} saniyedir sürüyor',
  'Sending, {seconds} s so far': 'Gönderiliyor, {seconds} saniyedir sürüyor',
  '{host} stopped answering.': '{host} yanıt vermeyi bıraktı.',
  '{host} stopped sending.': '{host} veri göndermeyi bıraktı.',
  "{host} redirected to another address; Emberline does not follow it with the account's token.":
    "{host} başka bir adrese yönlendirdi; Emberline hesabın token'ıyla oraya gitmez.",
  'A run is starting': 'Bir çalıştırma başlıyor',
  'Choose a branch name such as feature/login (no spaces, ~, ^, : or "..").':
    'feature/login gibi bir dal adı seçin (boşluk, ~, ^, : ya da ".." olmadan).',
  'There is no branch {name} here or on origin (as last read).':
    "Burada ya da origin'de (son okunduğu haliyle) {name} dalı yok.",
  'Could not create {name}: {gitMessage}': '{name} oluşturulamadı: {gitMessage}',
  'There is a branch {name} already.': '{name} dalı zaten var.',
  "Branches under {RUN_PREFIX} are the factory's run branches; choose another name.":
    '{RUN_PREFIX} altındaki dallar fabrikanın çalıştırma dallarıdır; başka bir ad seçin.',
  '{source} has no commits yet.': '{source} dalında henüz commit yok.',
  'There is no branch {name}.': '{name} dalı yok.',
  '{name} is checked out in a worktree, so it stays.': "{name} bir worktree'de açık, bu yüzden kalıyor.",
  '{name} is used by a run that is live or waiting to merge.':
    '{name}, çalışan ya da birleştirilmeyi bekleyen bir çalıştırma tarafından kullanılıyor.',
  '{name} has commits that are not in {defaultBranch} or {working}, so deleting it would lose them.':
    "{name} dalında {defaultBranch} ya da {working} dalında olmayan commit'ler var, silinirse kaybolurlar.",
  '{name} is the default branch; Emberline never deletes it.':
    '{name} varsayılan dal; Emberline onu asla silmez.',
  '{name} is the working branch; choose another working branch before deleting it.':
    '{name} çalışma dalı; silmeden önce başka bir çalışma dalı seçin.',
  "origin's {name} has commits that are not in {defaultBranch} or {working} here, so Emberline deleted nothing (here or on origin). Bring them in first, or delete it on the forge.":
    "origin'deki {name} dalında buradaki {defaultBranch} ya da {working} dalında olmayan commit'ler var, bu yüzden Emberline hiçbir şey silmedi (ne burada ne origin'de). Önce onları alın ya da dalı git sunucusunda silin.",
  "origin's {name} changed while Emberline was deleting it, so nothing was deleted (here or on origin). Look again and retry.":
    "origin'deki {name} dalı Emberline onu silerken değişti, bu yüzden hiçbir şey silinmedi (ne burada ne origin'de). Yeniden bakıp tekrar deneyin.",
  'There is no branch {name} here; it is only on origin. Tick "Also delete on origin" to delete it there.':
    'Burada {name} dalı yok; yalnızca origin\'de var. Orada silmek için "Origin\'de de sil" kutusunu işaretleyin.',
  'Deleted {name} on origin.': "{name} origin'de silindi.",
  '{name} was already gone on origin.': "{name} origin'de zaten yoktu.",
  'On origin it is deleted.': "Origin'de silindi.",
  'On origin it was already gone.': "Origin'de zaten yoktu.",
  '{name} moved while it was being deleted, so it stays here. {note} Look again.':
    '{name} silinirken değişti, bu yüzden burada kalıyor. {note} Yeniden bakın.',
  '{name} moved while it was being deleted, so it stays here. Look again.':
    '{name} silinirken değişti, bu yüzden burada kalıyor. Yeniden bakın.',
  'Deleted {name} here and on origin.': "{name} burada ve origin'de silindi.",
  'Deleted {name}; it was already gone on origin.': "{name} silindi; origin'de zaten yoktu.",
  'Deleted {name}.': '{name} silindi.',
  'The working branch stays {current} while runs are live or waiting to merge: {names}. Let them finish and merge, or stop them, then switch.':
    'Çalışan ya da birleştirilmeyi bekleyen çalıştırmalar varken çalışma dalı {current} olarak kalır: {names}. Bitip birleşmelerini bekleyin ya da onları durdurun, sonra geçin.',
  'The main workspace has changes that switching would overwrite: {why}':
    'Ana çalışma alanında, geçişin üzerine yazacağı değişiklikler var: {why}',
  'Could not switch the main workspace to {branch}: {why}':
    'Ana çalışma alanı {branch} dalına geçirilemedi: {why}',
  'Choose a branch, a tag or a full commit id.': 'Bir dal, etiket ya da tam commit kimliği seçin.',
  'There is no branch, tag or commit "{ref}" in this repository.':
    'Bu depoda "{ref}" adlı dal, etiket ya da commit yok.',
  'Use the full commit id, not an abbreviation.': 'Kısaltma yerine tam commit kimliğini kullanın.',
  'No signed-in agent can write release notes; write them yourself below.':
    'Oturumu açık hiçbir ajan sürüm notu yazamıyor; aşağıya kendiniz yazın.',
  'The working branch has no commits to write release notes for.':
    'Çalışma dalında sürüm notu yazılacak commit yok.',
  'The agent could not write the notes: {reason}.': 'Ajan notları yazamadı: {reason}.',
  'The {agent} agent returned no usable release notes.':
    '{agent} ajanı kullanılabilir sürüm notu döndürmedi.',
  'The release notes could not be drafted: {message}': 'Sürüm notlarının taslağı hazırlanamadı: {message}',
  'The draft was interrupted; draft again.': 'Taslak yarıda kaldı; yeniden hazırlayın.',
  'No approved checks in .emberline/worktree.yml': '.emberline/worktree.yml içinde onaylı kontrol yok',
  "origin's main moved during the release: Pull, then Retry":
    "origin'in main dalı sürüm sırasında değişti: pull yapın, sonra yeniden deneyin",
  "origin's main moved during the release: Pull, then start the release again":
    "origin'in main dalı sürüm sırasında değişti: pull yapın, sonra sürümü yeniden başlatın",
  'main has commits the working branch lacks; Pull first':
    "main'de çalışma dalında olmayan commit'ler var; önce pull yapın",
  'Emberline stopped during this step. Retry checks what it got done and goes on from there.':
    'Emberline bu adım sırasında durdu. Yeniden dene, neyin yapıldığını kontrol edip oradan devam eder.',
  "Origin's main moved after the checks; Retry checks it again.":
    "Origin'in main dalı kontrollerden sonra değişti; Yeniden dene onu yeniden kontrol eder.",
  '{main} moved during the release (something else changed it here), so Emberline stopped. Start the release again once {main2} is where you want it.':
    '{main} sürüm sırasında değişti (burada başka bir şey değiştirdi), bu yüzden Emberline durdu. {main} istediğiniz yere gelince sürümü yeniden başlatın.',
  'The runner did not answer; Retry once it is back.': 'Runner yanıt vermedi; geri gelince yeniden deneyin.',
  'The step failed.': 'Adım başarısız oldu.',
  "origin's {b} has commits {b2} here does not have yet; Pull first.":
    "origin'deki {b} dalında buradaki {b2} dalında henüz olmayan commit'ler var; önce pull yapın.",
  "{b} and origin's {b2} both have commits the other lacks; Pull first.":
    "{b} ile origin'deki {b2} dalının ikisinde de diğerinde olmayan commit'ler var; önce pull yapın.",
  "origin's {b} was rewritten, so its history no longer fits {b2} here; use Match origin on the Git page first.":
    'origin\'deki {b} dalı yeniden yazılmış, bu yüzden geçmişi buradaki {b2} dalına uymuyor; önce Git sayfasında "Origin ile eşitle"yi kullanın.',
  'The working branch is {main} itself: there is nothing to promote.':
    'Çalışma dalı {main} dalının kendisi: ana dala aktarılacak bir şey yok.',
  'The working branch is {main} itself.': 'Çalışma dalı {main} dalının kendisi.',
  '{main} already has everything on {working}.': '{main}, {working} dalındaki her şeyi zaten içeriyor.',
  'Promote only makes no tag and no release.': '"Yalnızca ana dala aktar" etiket ve sürüm oluşturmaz.',
  'There is no stopped release to retry.': 'Yeniden denenecek durmuş bir sürüm yok.',
  'There is no stopped release whose promote can be undone.':
    'Ana dala aktarımı geri alınabilecek durmuş bir sürüm yok.',
  '{main} is pushed to origin already, so its promote stays.':
    "{main} origin'e zaten push edilmiş, bu yüzden aktarımı kalıyor.",
  '{main} is where it was before the release; there is nothing to undo.':
    '{main} sürümden önceki yerinde; geri alınacak bir şey yok.',
  '{main} moved since the release stopped, so Emberline left it as it is.':
    '{main} sürüm durduktan sonra değişti, bu yüzden Emberline olduğu gibi bıraktı.',
  "Couldn't read origin ({error}), so Emberline cannot tell whether {main} is published there; {main2} stays as it is. Try again once origin answers.":
    'Origin okunamadı ({error}), bu yüzden Emberline {main} dalının orada yayımlanıp yayımlanmadığını bilemiyor; {main2} olduğu gibi kalıyor. Origin yanıt verince yeniden deneyin.',
  "Couldn't read origin, so Emberline cannot tell whether {main} is published there; {main2} stays as it is. Try again once origin answers.":
    'Origin okunamadı, bu yüzden Emberline {main} dalının orada yayımlanıp yayımlanmadığını bilemiyor; {main2} olduğu gibi kalıyor. Origin yanıt verince yeniden deneyin.',
  '{main} is on origin already, so its promote stays.': "{main} zaten origin'de, bu yüzden aktarımı kalıyor.",
  'Emberline is stopping; try again once it is back.': 'Emberline kapanıyor; geri gelince yeniden deneyin.',
  'A release is running already; wait for it to finish.': 'Bir sürüm zaten çalışıyor; bitmesini bekleyin.',
  'Type the version as v1.2.3: an optional v, three numbers, and an optional pre-release such as -rc.1.':
    'Sürümü v1.2.3 biçiminde yazın: isteğe bağlı v, üç sayı ve isteğe bağlı -rc.1 gibi bir ön sürüm.',
  '{working} has no commits here.': '{working} dalında burada commit yok.',
  '{working} moved since you looked (it is at {short} now); look at the release again.':
    '{working} siz baktıktan sonra değişti (şimdi {short} üzerinde); sürüme yeniden bakın.',
  '{main} has no commits yet.': '{main} dalında henüz commit yok.',
  'This project has no origin. Connect a repository in Project settings → Repository first.':
    "Bu projenin origin'i yok. Önce Proje ayarları → Depo'da bir depo bağlayın.",
  'The main workspace is on {checkedOut}, but the working branch is {working}. Switch back on the Git page (or check out {working2}) first.':
    'Ana çalışma alanı {checkedOut} dalında, ama çalışma dalı {working}. Önce Git sayfasında geri geçin (ya da {working2} dalını checkout edin).',
  'The main workspace is not on a branch, but the working branch is {working}. Switch back on the Git page (or check out {working2}) first.':
    'Ana çalışma alanı bir dalda değil, ama çalışma dalı {working}. Önce Git sayfasında geri geçin (ya da {working2} dalını checkout edin).',
  'The last release stopped with {main} changed here and not pushed. Retry it, or Undo promote, first.':
    'Son sürüm, {main} burada değişmiş ama push edilmemişken durdu. Önce yeniden deneyin ya da aktarımı geri alın.',
  'A run is merging into {working} right now ({names}); release once it has finished.':
    'Şu anda bir çalıştırma {working} ile birleşiyor ({names}); bitince sürüm çıkarın.',
  '{main} already has everything on {working}; there is nothing to promote.':
    '{main}, {working} dalındaki her şeyi zaten içeriyor; aktarılacak bir şey yok.',
  '{main} is at {latest} already and has nothing new to release.':
    '{main} zaten {latest} üzerinde ve yayımlanacak yeni bir şey yok.',
  'The tag {version} exists here already; choose another version.':
    '{version} etiketi burada zaten var; başka bir sürüm seçin.',
  "{main} has commits origin's {main2} does not have, and they are not part of this release. Push or remove them first.":
    "{main} dalında origin'deki {main2} dalında olmayan ve bu sürümün parçası olmayan commit'ler var. Önce onları push edin ya da kaldırın.",
  "This project's origin changed while Emberline read it, so nothing was started. Try again.":
    "Emberline okurken bu projenin origin'i değişti, bu yüzden hiçbir şey başlatılmadı. Yeniden deneyin.",
  "Couldn't read origin: {error}": 'Origin okunamadı: {error}',
  'origin has a tag {version} already; choose another version.':
    "origin'de {version} etiketi zaten var; başka bir sürüm seçin.",
  'Emberline stopped before this step: {detail}. Retry goes on from there.':
    'Emberline bu adımdan önce durdu: {detail}. Yeniden dene oradan devam eder.',
  'the start': 'başlangıç',
  'Released {version}': '{version} yayımlandı',
  'Promoted {working} into {main}': '{working}, {main} dalına aktarıldı',
  'Release {label} stopped at {detail}': '{label} sürümü şurada durdu: {detail}',
  promote: 'ana dala taşıma',
  checks: 'kontroller',
  changelog: 'değişiklik günlüğü',
  push_main: "ana dalın push'u",
  tag: 'etiketleme',
  push_tag: "etiketin push'u",
  forge_release: 'git sunucusundaki sürüm',
  sync_working: 'çalışma dalını güncelleme',
  'The working branch changed to {now} during the release; start the release again.':
    'Çalışma dalı sürüm sırasında {now} oldu; sürümü yeniden başlatın.',
  '{working} moved since you approved the release (a merge landed); look at the release again and start it again.':
    '{working} siz sürümü onayladıktan sonra değişti (bir birleştirme geldi); sürüme yeniden bakıp yeniden başlatın.',
  '{working} no longer has {short}, the commit this release was approved at; start the release again.':
    "{working} artık bu sürümün onaylandığı {short} commit'ini içermiyor; sürümü yeniden başlatın.",
  '{main} has no commits here.': '{main} dalında burada commit yok.',
  '{main} is checked out in a worktree, so Emberline did not move it. Check out another branch there, then Retry.':
    "{main} bir worktree'de açık, bu yüzden Emberline onu değiştirmedi. Orada başka bir dalı checkout edip yeniden deneyin.",
  'The checks failed.': 'Kontroller başarısız oldu.',
  'The checks did not run on this commit of main; Retry runs them.':
    "Kontroller main'in bu commit'inde çalışmadı; Yeniden dene onları çalıştırır.",
  '{main} has no CHANGELOG.md.': '{main} dalında CHANGELOG.md yok.',
  'CHANGELOG.md on {main} is not a regular file, so it was left as it is.':
    '{main} dalındaki CHANGELOG.md normal bir dosya değil, bu yüzden olduğu gibi bırakıldı.',
  'CHANGELOG.md is not UTF-8 text; the notes were not added.':
    'CHANGELOG.md UTF-8 metin değil; notlar eklenmedi.',
  'The release commit would have changed more than CHANGELOG.md, so it was not made.':
    "Sürüm commit'i CHANGELOG.md'den fazlasını değiştirecekti, bu yüzden yapılmadı.",
  "{main} here no longer has the release's commit {short}, so it was not pushed.":
    "Buradaki {main} dalında artık sürümün {short} commit'i yok, bu yüzden push edilmedi.",
  "origin's {main} has this release's commit already.":
    "origin'deki {main} bu sürümün commit'ini zaten içeriyor.",
  'There is no release commit to tag.': "Etiketlenecek sürüm commit'i yok.",
  'A tag {version} exists here already, on another commit; it was left as it is.':
    '{version} etiketi burada başka bir commit üzerinde zaten var; olduğu gibi bırakıldı.',
  'The tag {version} is gone here; Retry makes it again.':
    '{version} etiketi burada yok; Yeniden dene onu yeniden oluşturur.',
  'origin already has a tag {version} that names another object, so Emberline did not push its own. Remove one of them, then Retry.':
    "origin'de başka bir nesneyi gösteren {version} etiketi zaten var, bu yüzden Emberline kendisininkini push etmedi. Birini kaldırıp yeniden deneyin.",
  'The forge had this release already.': 'Git sunucusunda bu sürüm zaten vardı.',
  'No forge account for {host}: the tag is pushed, the release page is not':
    '{host} için git hesabı yok: etiket push edildi, sürüm sayfası oluşturulmadı',
  'The working branch changed to {now} during the release, so {working} was not brought up to {main}.':
    'Çalışma dalı sürüm sırasında {now} oldu, bu yüzden {working} dalı {main} ile güncellenmedi.',
  'The main workspace has changes that bringing {working} up to {main} would overwrite, so {working2} stayed as it was. Commit or discard them, then Retry. ({why})':
    'Ana çalışma alanında {working} dalını {main} ile güncellemenin üzerine yazacağı değişiklikler var, bu yüzden {working2} olduğu gibi kaldı. Onları commit edin ya da silin, sonra yeniden deneyin. ({why})',
  'Could not fast-forward {working} to {main}: {why}': '{working}, {main} dalına ileri sarılamadı: {why}',
  'Could not merge {main} into {working}: {gitMessage}':
    '{main}, {working} ile birleştirilemedi: {gitMessage}',
  'The main workspace has changes to files this would overwrite, so {main} stayed as it was. Commit or discard them, then try again. ({why})':
    'Ana çalışma alanında bunun üzerine yazacağı dosya değişiklikleri var, bu yüzden {main} olduğu gibi kaldı. Onları commit edin ya da silin, sonra yeniden deneyin. ({why})',
  'Could not move {main}: {why}': '{main} taşınamadı: {why}',
  '{main} is checked out in another worktree, so Emberline did not move it. Check out another branch there, then try again.':
    "{main} başka bir worktree'de açık, bu yüzden Emberline onu değiştirmedi. Orada başka bir dalı checkout edip yeniden deneyin.",
  'Name the commit to roll back to by its full id.': "Geri dönülecek commit'i tam kimliğiyle belirtin.",
  'The main workspace has no branch checked out, so there is nothing to roll back.':
    'Ana çalışma alanında açık dal yok, bu yüzden geri dönülecek bir şey yok.',
  '{sha} is not a commit of {branch}.': "{sha}, {branch} dalının bir commit'i değil.",
  '{branch} is at this commit already.': "{branch} zaten bu commit'te.",
  'A pull is checking a merge right now; roll back once it has finished.':
    'Şu anda bir pull bir birleştirmeyi kontrol ediyor; bitince geri dönün.',
  'The merge of {label} was undone. Bring the merge back first, or start the task again.':
    '{label} birleştirmesi geri alınmıştı. Önce birleştirmeyi geri getirin ya da görevi yeniden başlatın.',
  'Its merge into {target} was undone, so its work is not there any more.':
    '{target} dalına birleştirmesi geri alındı, bu yüzden işi artık orada değil.',
  "The other agent's result was kept, so this one was removed.":
    'Diğer ajanın sonucu tutuldu, bu yüzden bu sonuç kaldırıldı.',
  'The main workspace has no branch checked out.': 'Ana çalışma alanında açık bir dal yok.',
  '{branch} does not have a merge of this run.': '{branch} dalında bu çalıştırmanın birleştirmesi yok.',
  'Nothing of this work is left in {branch}, so there is nothing to undo.':
    '{branch} dalında bu işten bir şey kalmamış, geri alınacak bir şey yok.',
  '{branch} has this work again already, so there is nothing to bring back.':
    '{branch} dalında bu iş zaten yeniden var, geri getirilecek bir şey yok.',
  'A pull is checking a merge right now; try again once it has finished.':
    'Şu anda bir pull bir birleştirmeyi kontrol ediyor; bitince yeniden deneyin.',
  '{branch} has new commits since you looked. Check what would change, then try again.':
    "{branch} dalında siz baktıktan sonra yeni commit'ler oldu. Nelerin değişeceğini kontrol edip yeniden deneyin.",
  'The main workspace has uncommitted changes. Commit or discard them, then try again.':
    'Ana çalışma alanında commit edilmemiş değişiklikler var. Onları commit edin ya da silin, sonra yeniden deneyin.',
  'Later work changed the same lines, so nothing was changed.':
    'Sonraki işler aynı satırları değiştirdi, bu yüzden hiçbir şey değiştirilmedi.',
  'There is no conflict to resolve.': 'Çözülecek bir çakışma yok.',
  '{branch} has new commits since you looked. Check what would go, then try again.':
    "{branch} dalında siz baktıktan sonra yeni commit'ler oldu. Nelerin gideceğini kontrol edip yeniden deneyin.",
  'The main workspace has uncommitted changes. Commit or discard them, then roll back.':
    'Ana çalışma alanında commit edilmemiş değişiklikler var. Onları commit edin ya da silin, sonra geri dönün.',
  '{branch} stayed as it was, because of changes in the main workspace. ({refused})':
    '{branch}, ana çalışma alanındaki değişiklikler yüzünden olduğu gibi kaldı. ({refused})',
  'The project folder is not a git repository.': 'Proje klasörü bir git deposu değil.',
  'Emberline stopped while it was checking a merge for this pull, so the pull did not finish. Pull again.':
    'Emberline bu pull için bir birleştirmeyi kontrol ederken durdu, bu yüzden pull bitmedi. Yeniden pull yapın.',
  'There is no pull conflict to resolve.': 'Çözülecek bir pull çakışması yok.',
  "This project's origin changed while Emberline read it, so nothing was pulled. Pull again.":
    "Emberline okurken bu projenin origin'i değişti, bu yüzden hiçbir şey alınmadı. Yeniden pull yapın.",
  'Emberline is trying to resolve the conflicts of merging {label} into {working} (only purely additive ones) and checking the result; the pull finishes when that does.':
    'Emberline {label} ile {working} birleştirmesinin çakışmalarını (yalnızca tümüyle eklemeli olanları) çözüp sonucu kontrol etmeye çalışıyor; pull o bitince biter.',
  'merge conflict': 'birleştirme çakışması',
  'origin was rewritten': 'origin yeniden yazılmış',
  'branches diverged': 'dallar ayrışmış',
  'main has commits origin lacks': "main'de origin'de olmayan commit'ler var",
  'Pull stopped on {branch}: {reason}': 'Pull {branch} dalında durdu: {reason}',
  'The pull did not finish; pull again.': 'Pull bitmedi; yeniden pull yapın.',
  'The working branch changed to {nowWorking} during the pull, so nothing more was pulled. Pull again.':
    'Çalışma dalı pull sırasında {nowWorking} oldu, bu yüzden daha fazlası alınmadı. Yeniden pull yapın.',
  'The main workspace is on {branch}, but the working branch is {working}, so nothing was pulled. Switch back on the Git page (or check out {working2}), then pull again.':
    'Ana çalışma alanı {branch} dalında, ama çalışma dalı {working}, bu yüzden hiçbir şey alınmadı. Git sayfasında geri geçin (ya da {working2} dalını checkout edin), sonra yeniden pull yapın.',
  'The main workspace is not on a branch, but the working branch is {working}, so nothing was pulled. Switch back on the Git page (or check out {working2}), then pull again.':
    'Ana çalışma alanı bir dalda değil, ama çalışma dalı {working}, bu yüzden hiçbir şey alınmadı. Git sayfasında geri geçin (ya da {working2} dalını checkout edin), sonra yeniden pull yapın.',
  '{working} moved while Emberline checked the merge, so the merge was not applied. The next pull tries again.':
    '{working} Emberline birleştirmeyi kontrol ederken değişti, bu yüzden birleştirme uygulanmadı. Sonraki pull yeniden dener.',
  '{main} is checked out in another worktree, so Emberline did not move it. Check out another branch there, then pull again.':
    "{main} başka bir worktree'de açık, bu yüzden Emberline onu değiştirmedi. Orada başka bir dalı checkout edip yeniden pull yapın.",
  '{main} has commits of the release that is running, which pushes them itself, so nothing was pulled. Pull again once the release has finished.':
    "{main} dalında çalışan sürümün kendisinin push edeceği commit'ler var, bu yüzden hiçbir şey alınmadı. Sürüm bitince yeniden pull yapın.",
  "{main} has commits origin's {main2} does not have: the last release stopped before it pushed them, so nothing was pulled. Retry or Undo promote on the Release tab, then pull again.":
    "{main} dalında origin'deki {main2} dalında olmayan commit'ler var: son sürüm onları push etmeden durdu, bu yüzden hiçbir şey alınmadı. Sürüm sekmesinde yeniden deneyin ya da aktarımı geri alın, sonra yeniden pull yapın.",
  "{main} has commits origin's {main2} does not have (a promote that was not pushed yet), so nothing was pulled. Push {main3}, then pull again.":
    "{main} dalında origin'deki {main2} dalında olmayan commit'ler var (henüz push edilmemiş bir aktarım), bu yüzden hiçbir şey alınmadı. {main3} dalını push edin, sonra yeniden pull yapın.",
  "{main} and origin's {main2} both have commits the other lacks, so nothing was pulled. Emberline never merges into {main3} by itself: bring origin's {main4} in from a terminal, or use Match origin to take origin's.":
    "{main} ile origin'deki {main2} dalının ikisinde de diğerinde olmayan commit'ler var, bu yüzden hiçbir şey alınmadı. Emberline {main3} ile asla kendiliğinden birleştirme yapmaz: origin'deki {main4} dalını bir terminalden alın ya da origin'inkini almak için \"Origin ile eşitle\"yi kullanın.",
  "{main} no longer shares history with {working} (one of them was rewritten), so {main2} was not merged into {working2}. Match origin on {working3} takes origin's history, or merge them in a terminal.":
    '{main} artık {working} ile ortak geçmişe sahip değil (biri yeniden yazılmış), bu yüzden {main2}, {working2} ile birleştirilmedi. {working3} üzerinde "Origin ile eşitle" origin\'in geçmişini alır; ya da ikisini bir terminalde birleştirin.',
  "{n} of your {total} commit is already on origin with new hashes, so origin was probably rewritten. Match origin takes origin's history and keeps yours as a backup.{note}":
    "{total} commit'inizden {n} tanesi origin'de yeni hash'lerle zaten var, yani origin büyük olasılıkla yeniden yazılmış. \"Origin ile eşitle\" origin'in geçmişini alır ve sizinkini yedek olarak saklar.{note}",
  "{n} of your {total} commits are already on origin with new hashes, so origin was probably rewritten. Match origin takes origin's history and keeps yours as a backup.{note}":
    "{total} commit'inizden {n} tanesi origin'de yeni hash'lerle zaten var, yani origin büyük olasılıkla yeniden yazılmış. \"Origin ile eşitle\" origin'in geçmişini alır ve sizinkini yedek olarak saklar.{note}",
  ' 1 commit is not on origin; Match origin keeps it only in the backup.':
    ' 1 commit origin\'de yok; "Origin ile eşitle" onu yalnızca yedekte saklar.',
  ' {n} commits are not on origin; Match origin keeps them only in the backup.':
    ' {n} commit origin\'de yok; "Origin ile eşitle" onları yalnızca yedekte saklar.',
  '{names} and {n} more file': '{names} ve {n} dosya daha',
  '{names} and {n} more files': '{names} ve {n} dosya daha',
  'and {n} more': 've {n} tane daha',
  '{list}; and {n} more': '{list}; ve {n} tane daha',
  'service {service} sets container_name {name}': '{service} servisi container_name için {name} belirliyor',
  '{note} {key} is external ({name})': '{key} adlı {note} harici ({name})',
  '{note} {key} has the fixed name {name}': '{key} adlı {note} için sabit ad: {name}',
  volume: 'volume',
  network: 'ağ',
  'Nothing was pulled into {branch}: {message}': '{branch} dalına hiçbir şey alınmadı: {message}',
  "origin's {branch} no longer shares history with {branch2} here (it was rewritten and force-pushed), so nothing was pulled into it. Match origin takes origin's history and keeps the old tip under a backup ref.":
    "origin'deki {branch} artık buradaki {branch2} ile ortak geçmişe sahip değil (yeniden yazılıp zorla push edilmiş), bu yüzden hiçbir şey alınmadı. \"Origin ile eşitle\" origin'in geçmişini alır ve eski ucu bir yedek ref'inde saklar.",
  "Match origin takes origin's history instead and keeps yours as a backup.":
    '"Origin ile eşitle" bunun yerine origin\'in geçmişini alır ve sizinkini yedek olarak saklar.',
  'The main workspace has uncommitted changes, so Emberline did not bring {what} into {working}. Commit or discard them, then pull again. ({why})':
    'Ana çalışma alanında commit edilmemiş değişiklikler var, bu yüzden Emberline {what} içeriğini {working} dalına almadı. Onları commit edin ya da silin, sonra yeniden pull yapın. ({why})',
  'The main workspace has uncommitted changes, so Emberline did not bring {what} into {working}. Commit or discard them, then pull again.':
    'Ana çalışma alanında commit edilmemiş değişiklikler var, bu yüzden Emberline {what} içeriğini {working} dalına almadı. Onları commit edin ya da silin, sonra yeniden pull yapın.',
  '{label} and {working} changed the same lines in {list}, so {working2} was left as it was. Resolve it with a ticket, or merge {label2} in a terminal. {detail}':
    '{label} ile {working} şu dosyalarda aynı satırları değiştirmiş: {list}; bu yüzden {working2} olduğu gibi bırakıldı. Bir görevle çözün ya da {label2} dalını bir terminalde birleştirin. {detail}',
  '{label} and {working} changed the same lines in {list}, so {working2} was left as it was. Resolve it with a ticket, or merge {label2} in a terminal.':
    '{label} ile {working} şu dosyalarda aynı satırları değiştirmiş: {list}; bu yüzden {working2} olduğu gibi bırakıldı. Bir görevle çözün ya da {label2} dalını bir terminalde birleştirin.',
  'The main workspace has changes the pull would overwrite, so {working} stayed as it was. Commit or discard them, then pull again. ({why})':
    "Ana çalışma alanında pull'un üzerine yazacağı değişiklikler var, bu yüzden {working} olduğu gibi kaldı. Onları commit edin ya da silin, sonra yeniden pull yapın. ({why})",
  'Could not fast-forward {working}: {why}': '{working} ileri sarılamadı: {why}',
  '{working} has no commits yet.': '{working} dalında henüz commit yok.',
  'Could not merge {label} into {working}: {why}': '{label}, {working} ile birleştirilemedi: {why}',
  'Emberline could not resolve it by itself: the change is more than purely additive.':
    'Emberline bunu kendisi çözemedi: değişiklik tümüyle eklemeli değil.',
  'Emberline could not resolve it by itself: the changes are more than purely additive.':
    'Emberline bunu kendisi çözemedi: değişiklikler tümüyle eklemeli değil.',
  'Emberline could not resolve them by itself: the change is more than purely additive.':
    'Emberline bunları kendisi çözemedi: değişiklik tümüyle eklemeli değil.',
  'Emberline could not resolve them by itself: the changes are more than purely additive.':
    'Emberline bunları kendisi çözemedi: değişiklikler tümüyle eklemeli değil.',
  'Could not keep a backup of {branch}, so it was not changed.':
    '{branch} dalının yedeği alınamadı, bu yüzden değiştirilmedi.',
  'A pull is checking a merge right now; match origin once it has finished.':
    'Şu anda bir pull bir birleştirmeyi kontrol ediyor; bitince origin ile eşitleyin.',
  'Name the branch to match with origin.': 'Origin ile eşitlenecek dalı belirtin.',
  'Match origin is for {working} or {main}, the branches Emberline pulls.':
    '"Origin ile eşitle" Emberline\'ın pull yaptığı {working} ya da {main} dalı içindir.',
  'Match origin is for {working}, the branches Emberline pulls.':
    '"Origin ile eşitle" Emberline\'ın pull yaptığı {working} dalı içindir.',
  'origin has no branch {branch}, so there is nothing to match.':
    "origin'de {branch} dalı yok, bu yüzden eşitlenecek bir şey yok.",
  'A merge, cherry-pick or revert in the main workspace is not finished, so {branch} stayed as it was. Conclude or abort it, then try again.':
    'Ana çalışma alanındaki bir merge, cherry-pick ya da revert bitmemiş, bu yüzden {branch} olduğu gibi kaldı. Onu bitirin ya da iptal edin, sonra yeniden deneyin.',
  '{branch} is checked out in another worktree, so Emberline did not move it.':
    "{branch} başka bir worktree'de açık, bu yüzden Emberline onu değiştirmedi.",
  'The main workspace has changes that matching origin would overwrite, so {branch} stayed as it was and nothing was set aside. Commit, move or discard them, then match origin again. ({gitMessage})':
    'Ana çalışma alanında origin ile eşitlemenin üzerine yazacağı değişiklikler var, bu yüzden {branch} olduğu gibi kaldı ve hiçbir şey kenara ayrılmadı. Onları commit edin, taşıyın ya da silin, sonra yeniden eşitleyin. ({gitMessage})',
  '{branch} stays as it is while runs are live or waiting to merge: {names}. Their work is based on its current history; let them finish and merge, or set them aside, then match origin.':
    'Çalışan ya da birleştirilmeyi bekleyen çalıştırmalar varken {branch} olduğu gibi kalır: {names}. İşleri şu anki geçmişine dayanıyor; bitip birleşmelerini bekleyin ya da kenara ayırın, sonra origin ile eşitleyin.',
  '{branch} stays as it is while a run is starting, so nothing was set aside. Match origin again in a moment, once it has started.':
    'Bir çalıştırma başlarken {branch} olduğu gibi kalır, bu yüzden hiçbir şey kenara ayrılmadı. Birazdan, o başlayınca yeniden eşitleyin.',
  '{n} run was set aside; {branch} stayed as it was (its tip is also kept as {backup}): {reason}':
    '{n} çalıştırma kenara ayrıldı; {branch} olduğu gibi kaldı (ucu {backup} olarak da saklanıyor): {reason}',
  '{n} runs were set aside; {branch} stayed as it was (its tip is also kept as {backup}): {reason}':
    '{n} çalıştırma kenara ayrıldı; {branch} olduğu gibi kaldı (ucu {backup} olarak da saklanıyor): {reason}',
  '{n} run was set aside; {branch} stayed as it was, because {reason}':
    '{n} çalıştırma kenara ayrıldı; {branch} olduğu gibi kaldı, çünkü {reason}',
  '{n} runs were set aside; {branch} stayed as it was, because {reason}':
    '{n} çalıştırma kenara ayrıldı; {branch} olduğu gibi kaldı, çünkü {reason}',
  '{branch} stayed as it was, because {reason}': '{branch} olduğu gibi kaldı, çünkü {reason}',
  'the main workspace has changes that matching origin would overwrite (its tip is also kept as {backup}). Commit or discard them, then match origin again. ({refused})':
    'ana çalışma alanında origin ile eşitlemenin üzerine yazacağı değişiklikler var (ucu {backup} olarak da saklanıyor). Onları commit edin ya da silin, sonra origin ile yeniden eşitleyin. ({refused})',
  '{branch} now matches origin. Its old tip is kept as {backup}.':
    '{branch} artık origin ile aynı. Eski ucu {backup} olarak saklanıyor.',
  'Set aside by Match origin': '"Origin ile eşitle" ile kenara ayrıldı',
  '{id} is already in the list.': '{id} zaten listede.',
  'Invalid model id: {id}': 'Geçersiz model kimliği: {id}',
  '`{file}` did not finish in time': '`{file}` zamanında bitmedi',
  '`{file}` printed more than a model list can be':
    '`{file}` bir model listesinin olabileceğinden fazlasını yazdı',
  '`{file}` exited with {exitCode}: {said}': '`{file}` {exitCode} koduyla sonlandı: {said}',
  '`{file}` exited with {exitCode}': '`{file}` {exitCode} koduyla sonlandı',
  '`{file}` exited with an error: {said}': '`{file}` bir hatayla sonlandı: {said}',
  '`{file}` exited with an error': '`{file}` bir hatayla sonlandı',
  '`{file}` listed no models it could read': '`{file}` okunabilen bir model listelemedi',
  'Model discovery · {agent}': 'Model bulma · {agent}',
  'the model picker showed no models it could read': 'model seçici okunabilen bir model göstermedi',
  'it did not finish within {round} s and was stopped': '{round} sn içinde bitmedi ve durduruldu',
  '`codex debug models` printed no model catalog': '`codex debug models` model kataloğu yazmadı',
  "Claude Code's model picker showed no model rows it could read":
    "Claude Code'un model seçicisi okunabilen model satırı göstermedi",
  'its prompt did not appear': 'istemi görünmedi',
  'the /model picker did not open': '/model seçicisi açılmadı',
  'the picker did not close': 'seçici kapanmadı',
  '{names} and {count} more': '{names} ve {count} tane daha',
  '{providerName} has {n} new model': '{providerName} için {n} yeni model var',
  '{providerName} has {n} new models': '{providerName} için {n} yeni model var',
  "Couldn't read {provider}'s model list": '{provider} model listesi okunamadı',
  "Couldn't read {provider}'s model list ({cliVersion}): {reason}. The last list read stays; you can add a model by hand.":
    '{provider} model listesi okunamadı ({cliVersion}): {reason}. Son okunan liste geçerli kalıyor; elle model ekleyebilirsiniz.',
  "Couldn't read {provider}'s model list (unknown version): {reason}. The last list read stays; you can add a model by hand.":
    '{provider} model listesi okunamadı (sürüm bilinmiyor): {reason}. Son okunan liste geçerli kalıyor; elle model ekleyebilirsiniz.',
  'Fable now runs as Fable': 'Fable artık Fable olarak çalışıyor',
  'Routes on Fable ran on Opus until now; they run on Fable from now on: {routes}.':
    "Fable'a yönlendirilenler şimdiye kadar Opus'ta çalışıyordu; bundan sonra Fable'da çalışacaklar: {routes}.",
  'Emberline does not know the web server in front of it': 'Emberline, önündeki web sunucusunu tanımıyor',
  'Every visitor who comes through it looks like the same computer ({address}), so five wrong passwords from anyone close the sign-in for 15 minutes for every browser that never signed in before. Set EMBERLINE_TRUST_PROXY to the address of that web server, and have it overwrite X-Forwarded-For.':
    'Oradan gelen her ziyaretçi aynı bilgisayar ({address}) gibi görünüyor. Bu yüzden birinin beş yanlış parolası girişi, daha önce hiç oturum açmamış her tarayıcıya 15 dakika kapatır. EMBERLINE_TRUST_PROXY ayarına o web sunucusunun adresini yazın ve sunucunun X-Forwarded-For başlığının üzerine yazmasını sağlayın.',
  'Gemini CLI was removed': 'Gemini CLI kaldırıldı',
  'Emberline no longer runs Gemini CLI; Antigravity stays.{note} Gemini steps were dropped, not moved; Antigravity can be added to a route by hand in Settings. Old Gemini runs stay in the list, and any still open were ended; hand them off to another agent to carry on. Antigravity now needs its own Google sign-in; a Gemini API key no longer runs it. The Gemini API key stays for Aider.':
    "Emberline artık Gemini CLI çalıştırmıyor; Antigravity kalıyor.{note} Gemini adımları taşınmadı, kaldırıldı; Antigravity Ayarlar'dan bir yönlendirmeye elle eklenebilir. Eski Gemini çalıştırmaları listede kalır, açık olanlar sonlandırıldı; devam etmek için başka bir ajana devredin. Antigravity artık kendi Google oturumunu istiyor; Gemini API anahtarı onu çalıştırmıyor. Gemini API anahtarı Aider için kalıyor.",
  ' What changed: {list}.': ' Değişenler: {list}.',
  'the subscription key is not valid': 'abonelik anahtarı geçerli değil',
  'the subscription secret is not valid': 'abonelik gizli değeri geçerli değil',
  'at most {MAX_DEVICES} devices; remove one first': 'en çok {MAX_DEVICES} cihaz; önce birini kaldırın',
  'device not found': 'cihaz bulunamadı',
  'Run "{label}" has shown no progress for a long time and may be stuck. Have a look at its terminal.':
    '"{label}" çalıştırması uzun süredir ilerleme göstermedi, takılmış olabilir. Terminaline bir bakın.',
  'Run "{label}" is paused at the token limit of its task. Decide whether it goes on.':
    '"{label}" çalıştırması görevinin token sınırında duraklatıldı. Devam edip etmeyeceğine siz karar verin.',
  'Run "{label}" cannot finish its ticket and needs you:{items}':
    '"{label}" çalıştırması görevini bitiremiyor ve sizi bekliyor:{items}',
  'Run "{label}" is held for you: {detail}. The ticket stays in Review until you answer it.':
    '"{label}" çalıştırması sizin için bekletiliyor: {detail}. Siz yanıtlayana kadar görev İnceleme\'de kalır.',
  'Run "{label}" is held for you. The ticket stays in Review until you answer it.':
    '"{label}" çalıştırması sizin için bekletiliyor. Siz yanıtlayana kadar görev İnceleme\'de kalır.',
  'Run "{label}" ({lastEvent}) is waiting for your input or permission.\n{quoted}':
    '"{label}" çalıştırması ({lastEvent}) yanıtınızı ya da izninizi bekliyor.\n{quoted}',
  'Run "{label}" ({lastEvent}) is waiting for your input or permission.':
    '"{label}" çalıştırması ({lastEvent}) yanıtınızı ya da izninizi bekliyor.',
  'Run "{label}" (prompt) is waiting for your input or permission.\n{quoted}':
    '"{label}" çalıştırması (istem) yanıtınızı ya da izninizi bekliyor.\n{quoted}',
  'Run "{label}" (prompt) is waiting for your input or permission.':
    '"{label}" çalıştırması (istem) yanıtınızı ya da izninizi bekliyor.',
  'Factory paused: {label}': 'Fabrika duraklatıldı: {label}',
  'Schedule could not start: {name}': 'Zamanlama başlayamadı: {name}',
  '{name} is archived. Restore it before you start a task in it.':
    '{name} arşivde. İçinde bir görev başlatmadan önce projeyi arşivden çıkarın.',
  '{count} task is still open in {name}. Wait for it or stop it, then archive the project.':
    '{name} projesinde {count} görev hâlâ açık. Bitmesini bekleyin ya da durdurun, sonra projeyi arşivleyin.',
  '{count} tasks are still open in {name}. Wait for them or stop them, then archive the project.':
    '{name} projesinde {count} görev hâlâ açık. Bitmelerini bekleyin ya da durdurun, sonra projeyi arşivleyin.',
  'Every project of this group is archived.': 'Bu gruptaki bütün projeler arşivde.',
  'You already have a template called "{name}".': '"{name}" adında bir şablonunuz zaten var.',
  'You can save up to {count} templates. Delete one first.':
    'En fazla {count} şablon kaydedebilirsiniz. Önce birini silin.',
  'The automatic backup failed': 'Otomatik yedek alınamadı',
  'Resets at {toLocaleTimeString}.': 'Sıfırlanma saati: {toLocaleTimeString}.',
  'Reset time unknown; probing again at {resumeAt}.':
    'Sıfırlanma zamanı bilinmiyor; {resumeAt} saatinde yeniden yoklanacak.',
  '{note} quota reached': '{note} kotası doldu',
  '{note} quota is back': '{note} kotası geri geldi',
  '{name} (all models)': '{name} (tüm modeller)',
  '{name} API key (all models)': '{name} API anahtarı (tüm modeller)',
  '{name} API key ({pool})': '{name} API anahtarı ({pool})',
  '{name} AI credits (all models)': '{name} AI kredileri (tüm modeller)',
  '{name} AI credits ({pool})': '{name} AI kredileri ({pool})',
  '{n} notifications from your quiet hours': 'Sessiz saatlerinizden {n} bildirim',
  'a time must look like 22:00': 'saat 22:00 biçiminde olmalı',
  'unknown time zone': 'bilinmeyen saat dilimi',
  'quiet hours must end at another time than they start':
    'sessiz saatlerin bitişi başlangıcından farklı bir saat olmalı',
  'invalid notification settings': 'bildirim ayarları geçersiz',
  'notification URL is required when notifications are enabled':
    'bildirimler açıkken bildirim adresi gerekir',
  'notification URL must be a valid http(s) URL': 'bildirim adresi geçerli bir http(s) adresi olmalı',
  'the address of Emberline must be a valid http(s) URL':
    'Emberline adresi geçerli bir http(s) adresi olmalı',
  'Emberline test notification': 'Emberline deneme bildirimi',
  'Emberline notifications work': 'Emberline bildirimleri çalışıyor',
  'Archiving build outputs took longer than {round} s and was stopped':
    "Derleme çıktılarını arşivleme {round} sn'den uzun sürdü ve durduruldu",
  'Archiving build outputs ran out of time; the worktree is kept and archiving is tried again at the next clean-up':
    'Derleme çıktılarını arşivlemenin süresi doldu; worktree korunuyor ve arşivleme sonraki temizlikte yeniden denenecek',
  'Archiving build outputs took longer than {round} s; the worktree was pruned without waiting for it':
    "Derleme çıktılarını arşivleme {round} sn'den uzun sürdü; worktree onu beklemeden temizlendi",
  'no such build output': 'böyle bir derleme çıktısı yok',
  'file no longer on disk': 'dosya artık diskte değil',
  'Could not archive build outputs: {error}': 'Derleme çıktıları arşivlenemedi: {error}',
  'quota cleanup failed: {error}': 'kota temizliği başarısız oldu: {error}',
  'The workspaces volume is nearly full ({formatBytes} free); {count} build output(s) were not archived so at least {formatBytes2} stays free':
    'workspaces birimi neredeyse dolu ({formatBytes} boş); en az {formatBytes2} boş kalsın diye {count} derleme çıktısı arşivlenmedi',
  "{name} ({formatBytes}) is larger than the project's whole build output quota ({formatBytes2}) and was not archived":
    '{name} ({formatBytes}), projenin tüm derleme çıktısı kotasından ({formatBytes2}) büyük olduğu için arşivlenmedi',
  "Pinned build outputs fill the project's quota ({formatBytes} of {formatBytes2}); {count} new output(s) were not archived. Unpin or delete some, or raise the quota.":
    'Sabitlenmiş derleme çıktıları projenin kotasını dolduruyor ({formatBytes} / {formatBytes2}); {count} yeni çıktı arşivlenmedi. Bazılarının sabitlemesini kaldırın, silin ya da kotayı artırın.',
  "The project's build output quota ({formatBytes}) has no room for {count} more output(s) of this run; the newest ones were archived.":
    'Projenin derleme çıktısı kotasında ({formatBytes}) bu çalıştırmanın {count} çıktısı için daha yer yok; en yenileri arşivlendi.',
  'Could not archive {count} build output(s): {error}': '{count} derleme çıktısı arşivlenemedi: {error}',
  'the archive pass was stopped (time limit or project deleted)':
    'arşivleme durduruldu (süre sınırı ya da proje silindi)',
  'unusable file name: {name}': 'kullanılamaz dosya adı: {name}',
  '{abs} is a symbolic link': '{abs} sembolik bağlantı',
  '{abs} resolves outside the expected place': '{abs} beklenen yerin dışına çıkıyor',
  '{abs} is not a regular file': '{abs} normal bir dosya değil',
  'the file shrank while it was copied': 'dosya kopyalanırken küçüldü',
  'the file shrank while it was read': 'dosya okunurken küçüldü',
  'invalid path': 'geçersiz yol',
  '{relDir} is not a directory': '{relDir} bir klasör değil',
  'invalid name': 'geçersiz ad',
  'timed out waiting for ptyd': 'ptyd beklenirken zaman aşımı',
  "Main's latest commit is not this merge, so Keep main pushed did not push it. Check main, then push it from Project settings → Repository.":
    "main'in son commit'i bu birleştirme değil, bu yüzden Sürekli push onu push etmedi. main'i kontrol edin, sonra Proje ayarları → Depo'dan push edin.",
  'Main changed during the merge; Emberline did not record it for pushing.':
    'main birleştirme sırasında değişti; Emberline bunu push için kaydetmedi.',
  "This project's repository changed after the merge, so Keep main pushed did not push it. Push main from Project settings → Repository.":
    "Birleştirmeden sonra bu projenin deposu değişti, bu yüzden Sürekli push onu push etmedi. main'i Proje ayarları → Depo'dan push edin.",
  'Waiting for the runner; origin is read again when it answers.':
    'Runner bekleniyor; yanıt verince origin yeniden okunur.',
  'Waiting for the runner; main is pushed when it answers.':
    'Runner bekleniyor; yanıt verince main push edilir.',
  "The remote's main has commits this project doesn't have. Pull them in from a terminal, then push again.":
    "Uzak deponun main dalında bu projede olmayan commit'ler var. Onları bir terminalden alın, sonra yeniden push edin.",
  "The remote's {branch} has commits this project's main doesn't have (someone pushed to it). Emberline never forces it: merge {branch2} into main on the forge or delete it there, then push again.":
    "Uzak depodaki {branch} dalında bu projenin main dalında olmayan commit'ler var (biri push etmiş). Emberline onu asla zorlamaz: {branch2} dalını git sunucusunda main ile birleştirin ya da orada silin, sonra yeniden push edin.",
  "{branch}'s latest commit is not this merge, so Keep pushed did not push it. Check {branch2}, then push it from a terminal.":
    "{branch} dalının son commit'i bu birleştirme değil, bu yüzden Sürekli push onu push etmedi. {branch2} dalını kontrol edin, sonra bir terminalden push edin.",
  "The remote's {branch} has commits this project's {branch2} doesn't have. Emberline never forces it: pull them in, then the next merge pushes it again.":
    "Uzak depodaki {branch} dalında bu projedeki {branch2} dalında olmayan commit'ler var. Emberline onu asla zorlamaz: onları alın, sonraki birleştirme yeniden push eder.",
  'Remove the user name and token from the URL; Emberline uses the forge account.':
    "Adresten kullanıcı adını ve token'ı kaldırın; Emberline git hesabını kullanır.",
  'Enter a repository URL such as https://github.com/you/app.git or git@github.com:you/app.git.':
    'https://github.com/siz/app.git ya da git@github.com:siz/app.git gibi bir depo adresi girin.',
  'Emberline reaches a repository only over https, http, ssh or an scp-style host:path address (such as git@host:owner/repo.git). Change origin in Project settings → Repository; a local path or a file:// or git:// address is not allowed.':
    "Emberline bir depoya yalnızca https, http, ssh ya da scp biçimindeki host:yol adresiyle (git@host:owner/repo.git gibi) ulaşır. origin'i Proje ayarları → Depo'dan değiştirin; yerel yol, file:// ya da git:// adresi kabul edilmez.",
  "Remove the password from the address: git can't use it there and would show it in the clone's output. Use an ssh key, or add a forge account for this server in Settings.":
    "Parolayı adresten kaldırın: git onu orada kullanamaz ve klonlama çıktısında gösterir. Bir ssh anahtarı kullanın ya da Ayarlar'da bu sunucu için bir git hesabı ekleyin.",
  'Emberline pushes and reads only a branch or a tag on origin, not {stringify}.':
    "Emberline origin'de yalnızca bir dalı ya da etiketi push eder ve okur, {stringify} değil.",
  "origin's main changed while Emberline read it. Press Refresh again.":
    "Emberline okurken origin'in main dalı değişti. Yeniden Yenile'ye basın.",
  'Push failed: {error}': 'Push başarısız oldu: {error}',
  'Emberline only creates a tag on origin; it never moves or deletes one.':
    "Emberline origin'de yalnızca etiket oluşturur; asla taşımaz ya da silmez.",
  "{ref} names no tag or commit in this project's repository.":
    "{ref}, bu projenin deposunda bir etiketi ya da commit'i göstermiyor.",
  "origin's {name} changed while Emberline read it. Press Refresh again.":
    "Emberline okurken origin'deki {name} dalı değişti. Yeniden Yenile'ye basın.",
  'The main workspace is not on a branch (detached HEAD).':
    'Ana çalışma alanı bir dalda değil (detached HEAD).',
  'The integration branch must not be {defaultBranch}, the default branch; choose "the default branch" to push it.':
    'Entegrasyon dalı, varsayılan dal olan {defaultBranch} olamaz; onu push etmek için "varsayılan dal" seçeneğini seçin.',
  'The merge went into {branch}, which is checked out in the main workspace; Keep main pushed pushes only {defaultBranch}.':
    'Birleştirme, ana çalışma alanında açık olan {branch} dalına yapıldı; Sürekli push yalnızca {defaultBranch} dalını push eder.',
  'The merge went into {branch}, which is checked out in the main workspace; Keep pushed pushes only {working}, the working branch.':
    'Birleştirme, ana çalışma alanında açık olan {branch} dalına yapıldı; Sürekli push yalnızca çalışma dalı olan {working} dalını push eder.',
  'origin has a separate push URL. Emberline pushes only where it reads from; remove remote.origin.pushurl.':
    "origin'in ayrı bir push adresi var. Emberline yalnızca okuduğu yere push eder; remote.origin.pushurl ayarını kaldırın.",
  'origin ({display}) is not the repository connected for this project. Connect it under "Connect an existing repository" first.':
    'origin ({display}) bu projeye bağlı depo değil. Önce "Var olan bir depoyu bağla" altında bağlayın.',
  "origin already points at {display}, with more than the repository's address in its URL, such as a user name or token. Replace it with the clean URL?":
    'origin zaten {display} adresini gösteriyor ve adresinde deponunkinden fazlası var (kullanıcı adı ya da token gibi). Yalın adresle değiştirilsin mi?',
  'This project already has origin {display}. Replace it?':
    "Bu projenin origin'i zaten {display}. Değiştirilsin mi?",
  'The agent waits for your answer.': 'Ajan yanıtınızı bekliyor.',
  'The run has not started yet.': 'Çalıştırma henüz başlamadı.',
  'The run is waiting to go on.': 'Çalıştırma devam etmeyi bekliyor.',
  'The agent is still working.': 'Ajan hâlâ çalışıyor.',
  'The checks are still running.': 'Kontroller hâlâ çalışıyor.',
  'This project is not a git repository, so there is nothing to merge.':
    'Bu proje bir git deposu değil, bu yüzden birleştirilecek bir şey yok.',
  'Match origin replaced the history this work is based on.':
    '"Origin ile eşitle" bu işin dayandığı geçmişi değiştirdi.',
  'The working copy of this run is gone, and its work is not merged.':
    'Bu çalıştırmanın çalışma kopyası yok ve işi birleştirilmemiş.',
  'It conflicts with {target} in {n} file.': '{target} ile {n} dosyada çakışıyor.',
  'It conflicts with {target} in {n} files.': '{target} ile {n} dosyada çakışıyor.',
  '{n} blocking comment is open.': '{n} engelleyici yorum açık.',
  '{n} blocking comments are open.': '{n} engelleyici yorum açık.',
  'Check that {n} blocking comment from the previous attempt was addressed.':
    'Önceki denemedeki {n} engelleyici yorumun ele alındığını kontrol edin.',
  'Check that {n} blocking comments from the previous attempt were addressed.':
    'Önceki denemedeki {n} engelleyici yorumun ele alındığını kontrol edin.',
  '{n} secret found in the changes.': 'Değişikliklerde {n} gizli bilgi bulundu.',
  '{n} secrets found in the changes.': 'Değişikliklerde {n} gizli bilgi bulundu.',
  '{n} file': '{n} dosya',
  '{n} files': '{n} dosya',
  '{n} secret found': '{n} gizli bilgi bulundu',
  '{n} secrets found': '{n} gizli bilgi bulundu',
  'The agent is blocked: {quoted}': 'Ajan engellendi: {quoted}',
  'The agent is blocked.': 'Ajan engellendi.',
  'The run failed, so its work may not be complete.':
    'Çalıştırma başarısız oldu, bu yüzden işi tamamlanmamış olabilir.',
  'The run was stopped, so its work may not be complete.':
    'Çalıştırma durduruldu, bu yüzden işi tamamlanmamış olabilir.',
  'Blocking review comments': 'Engelleyici inceleme yorumları',
  'The deterministic audit could not read the changes.': 'Kural tabanlı denetim değişiklikleri okuyamadı.',
  'The changes could not be checked for secrets': 'Değişikliklerde gizli bilgi aranamadı',
  'the changes are too large or could not be read, so nobody looked for secrets in them; look through them before you merge':
    'değişiklikler çok büyük ya da okunamadı, bu yüzden içlerinde gizli bilgi aranamadı; birleştirmeden önce gözden geçirin',
  'Nothing was committed or pushed: the changes are too large or could not be read, so nobody looked for secrets in them. This check can be switched off in the settings.':
    'Hiçbir şey kaydedilmedi ya da gönderilmedi: değişiklikler çok büyük ya da okunamadı, bu yüzden içlerinde gizli bilgi aranamadı. Bu denetim ayarlardan kapatılabilir.',
  'The changes are too large or could not be read, so they were not checked.':
    'Değişiklikler çok büyük ya da okunamadı, bu yüzden denetlenmedi.',
  'Secret found in the diff': 'Farkta gizli bilgi bulundu',
  'Not run on this work': 'Bu işte çalıştırılmadı',
  'Switched off': 'Kapalı',
  'Could not run': 'Çalıştırılamadı',
  'Nothing was checked: this project has no build, lint or test command':
    'Hiçbir şey kontrol edilmedi: bu projede derleme, lint ya da test komutu yok',
  'Could not be checked': 'Kontrol edilemedi',
  'None found': 'Bulunmadı',
  'Nothing found': 'Bir şey bulunmadı',
  '{n} finding': '{n} bulgu',
  '{n} findings': '{n} bulgu',
  'No changes asked for': 'Değişiklik istenmedi',
  'Asks for changes': 'Değişiklik istiyor',
  'this run carries no blocking feedback to verify':
    'bu çalıştırmada doğrulanacak engelleyici geri bildirim yok',
  'no such review comment': 'böyle bir inceleme yorumu yok',
  'a {status} comment cannot be reopened': '{status} durumundaki yorum yeniden açılamaz',
  'a mode can be chosen only for a new run': 'kip yalnızca yeni bir çalıştırma için seçilebilir',
  'nothing to send: add a comment or a note': 'gönderilecek bir şey yok: yorum ya da not ekleyin',
  'too much feedback in one round — resolve or split':
    'tek seferde çok fazla geri bildirim — bazılarını çözün ya da bölün',
  'only a ticket run can start a new run': 'yalnızca bir görev çalıştırması yeni çalıştırma başlatabilir',
  'the ticket text leaves no room for review feedback':
    'görev metni inceleme geri bildirimine yer bırakmıyor',
  'Pick a model id, not "auto".': '"auto" değil, bir model kimliği seçin.',
  'Models of your own servers come from Settings, Local models.':
    'Kendi sunucularınızın modelleri Ayarlar, Yerel modeller bölümünden gelir.',
  'Unknown provider: {raw}': 'Bilinmeyen sağlayıcı: {raw}',
  'Unknown provider.': 'Bilinmeyen sağlayıcı.',
  'A model id is letters, digits and . _ : / @ - only, and starts with a letter or digit.':
    'Model kimliği yalnızca harf, rakam ve . _ : / @ - içerir ve harf ya da rakamla başlar.',
  'Only models you added can be removed': 'Yalnızca sizin eklediğiniz modeller kaldırılabilir',
  'no such notice': 'böyle bir bildirim yok',
  'invalid subscription': 'geçersiz abonelik',
  'The project files were committed, but the choices, gates and worktree approval could not be saved. Adopt again with nothing ticked, or set them in the project settings.':
    'Proje dosyaları commit edildi ama seçimler, kontroller ve worktree onayı kaydedilemedi. Hiçbir şey işaretlemeden yeniden içe aktarın ya da proje ayarlarından belirleyin.',
  'The project files were committed, but the [Factory] ticket could not be created. Start the factory from the project.':
    'Proje dosyaları commit edildi ama [Factory] görevi oluşturulamadı. Fabrikayı projeden başlatın.',
  "A project's own SSH key is only for an ssh address (such as git@host:owner/repo.git); an https address uses a forge account or none.":
    'Projenin kendi SSH anahtarı yalnızca ssh adresi içindir (git@host:owner/repo.git gibi); https adresi bir git hesabı kullanır ya da hiç kullanmaz.',
  'directory already exists and is not empty: {projectPath}': 'klasör zaten var ve boş değil: {projectPath}',
  'git init failed': 'git init başarısız oldu',
  'The project folder could not be written ({code}). Nothing was created.':
    'Proje klasörüne yazılamadı ({code}). Hiçbir şey oluşturulmadı.',
  'The project was created, but its tickets could not be created. Add them from the board.':
    'Proje oluşturuldu ama görevleri oluşturulamadı. Onları panodan ekleyin.',
  '"{folder}" is being created by the wizard': '"{folder}" sihirbaz tarafından oluşturuluyor',
  '"{folder}" is already a project': '"{folder}" zaten bir proje',
  'a project with slug "{slug}" already exists': '"{slug}" kısa adlı bir proje zaten var',
  'name must contain at least one letter or digit': 'adda en az bir harf ya da rakam olmalı',
  'Reference files and links are only accepted when the wizard creates a new project.':
    'Başvuru dosyaları ve bağlantıları yalnızca sihirbaz yeni bir proje oluştururken kabul edilir.',
  'a project with slug "{slug}" is being created': '"{slug}" kısa adlı bir proje oluşturuluyor',
  'directory already exists: {projectPath}': 'klasör zaten var: {projectPath}',
  'This project was not imported from a repository address.':
    'Bu proje bir depo adresinden içe aktarılmamış.',
  'The clone is being started.': 'Klonlama başlatılıyor.',
  'The repository is still being cloned.': 'Depo hâlâ klonlanıyor.',
  'The repository is already cloned.': 'Depo zaten klonlanmış.',
  'no such run for this project': 'bu projede böyle bir çalıştırma yok',
  'The agent has not finished. Wait for it, or stop it first.':
    'Ajan bitirmedi. Bekleyin ya da önce durdurun.',
  '{blocking} blocking review comment is still open': '{blocking} engelleyici inceleme yorumu hâlâ açık',
  '{blocking} blocking review comments are still open': '{blocking} engelleyici inceleme yorumu hâlâ açık',
  'no such demo target': 'böyle bir demo hedefi yok',
  'demo link expired or unknown': 'demo bağlantısının süresi dolmuş ya da bağlantı bilinmiyor',
  'Follow the Anthropic OAuth URL in the terminal to sign in with your Claude subscription.':
    'Claude aboneliğinizle oturum açmak için terminaldeki Anthropic OAuth adresini izleyin.',
  'Open the URL in your browser, sign in with your Google account, and paste the code it shows into the terminal. If the CLI asks how to sign in first, choose Google OAuth.':
    'Adresi tarayıcınızda açın, Google hesabınızla oturum açın ve gösterilen kodu terminale yapıştırın. CLI önce nasıl oturum açacağınızı sorarsa Google OAuth seçin.',
  'Open the URL in your browser and enter the code shown in the terminal. If OpenAI refuses the code, turn on device code sign-in for Codex in your ChatGPT security settings first.':
    'Adresi tarayıcınızda açın ve terminalde gösterilen kodu girin. OpenAI kodu reddederse önce ChatGPT güvenlik ayarlarınızda Codex için cihaz koduyla oturum açmayı etkinleştirin.',
  'Open the URL in your browser and enter the code shown in the terminal.':
    'Adresi tarayıcınızda açın ve terminalde gösterilen kodu girin.',
  'Aider uses your configured Anthropic, OpenAI, or Gemini credentials.':
    'Aider, ayarladığınız Anthropic, OpenAI ya da Gemini kimlik bilgilerini kullanır.',
  'OpenCode uses the models of your own servers and needs no sign-in.':
    'OpenCode kendi sunucularınızın modellerini kullanır ve oturum istemez.',
  'only http(s) URLs can be opened in the live browser':
    'canlı tarayıcıda yalnızca http(s) adresleri açılabilir',
  'project removed': 'proje kaldırıldı',
  'the fingerprint does not match the host key': 'parmak izi sunucu anahtarıyla eşleşmiyor',
  Shell: 'Kabuk',
  'runner disconnected': 'runner bağlantısı kesildi',
  'no such run in this project': 'bu projede böyle bir çalıştırma yok',
  'the app runs, but nothing answers at its root address: open one of its endpoints':
    'uygulama çalışıyor ama ana adresinde bir şey yok: endpointlerinden birini açın',
  'the container preview is still starting; this is the static build':
    'konteyner önizlemesi hâlâ başlıyor; bu statik derleme',
  'no preview is running and there is no demo build yet: run Build & Verify':
    "çalışan önizleme yok ve henüz demo derlemesi de yok: Derle ve doğrula'yı çalıştırın",
  'the preview failed': 'önizleme başarısız oldu',
  "The project's build and test commands could not be checked: {message}":
    'Projenin derleme ve test komutları denetlenemedi: {message}',
  'The file could not be deleted: {message}': 'Dosya silinemedi: {message}',
  '.emberline/worktree.yml could not be checked: {message}':
    '.emberline/worktree.yml kontrol edilemedi: {message}',
  'the build gate is off': 'derleme kapısı kapalı',
  'the project has no build, lint or test checks': 'projede derleme, lint ya da test kontrolü yok',
  'Pre-Commit Secret Guard blocked commit ({secretLeakCount} secret leak(s) detected) — {file}:{line}: {message}':
    "Commit öncesi gizli bilgi koruması commit'i engelledi ({secretLeakCount} gizli bilgi sızıntısı bulundu) — {file}:{line}: {message}",
  'Pre-Commit Secret Guard blocked commit ({secretLeakCount} secret leak(s) detected)':
    "Commit öncesi gizli bilgi koruması commit'i engelledi ({secretLeakCount} gizli bilgi sızıntısı bulundu)",
  'repository has no commits yet, or the clone is still running':
    'depoda henüz commit yok ya da klonlama hâlâ sürüyor',
  'git worktree add failed: {stderr}': 'git worktree add başarısız oldu: {stderr}',
  'git worktree add failed': 'git worktree add başarısız oldu',
  'too many branches named {branch}-*': '{branch}-* adında çok fazla dal var',
  'invalid file path': 'geçersiz dosya yolu',
  'path outside worktree is not allowed': 'worktree dışındaki yola izin verilmiyor',
  '{rel} is a symlink, lies behind one or is not a regular file':
    '{rel} bir sembolik bağlantı, bir bağlantının arkasında ya da normal bir dosya değil',
  '{rel} is larger than {MAX_ANCHOR_BYTES} bytes': '{rel} {MAX_ANCHOR_BYTES} bayttan büyük',
  '{rel} is binary': '{rel} ikili (binary) dosya',
  'project is not a git repository': 'proje bir git deposu değil',
  'no changes staged to commit': 'commit edilecek hazırlanmış değişiklik yok',
  'git commit failed: {stderr}': 'git commit başarısız oldu: {stderr}',
  'git commit failed': 'git commit başarısız oldu',
  'run does not have a dedicated git branch': 'çalıştırmanın kendine ait bir git dalı yok',
  'refusing to push to protected/default branch "{targetBranch}"':
    'korumalı/varsayılan "{targetBranch}" dalına push yapılmaz',
  "this run has no branch of its own; Emberline pushes only a run branch with the forge account or Emberline's SSH key":
    'bu çalıştırmanın kendi dalı yok; Emberline git hesabıyla ya da kendi SSH anahtarıyla yalnızca çalıştırma dallarını push eder',
  'refusing to push: the run\'s worktree is on "{currentBranch}", not on its branch "{branch}"':
    'push yapılmadı: çalıştırmanın worktree\'si kendi "{branch}" dalında değil, "{currentBranch}" dalında',
  'git push failed: {error}': 'git push başarısız oldu: {error}',
  "git push failed: the remote {branch} has commits this run doesn't have":
    "git push başarısız oldu: uzak depodaki {branch} dalında bu çalıştırmada olmayan commit'ler var",
  'Pushed {branch} to {url}': '{branch}, {url} adresine push edildi',
  'no "origin" remote is configured for this repository': 'bu depoda "origin" uzak deposu ayarlı değil',
  'Pushed {branchToPush} to origin': "{branchToPush} origin'e push edildi",
  'artifact not found': 'dosya bulunamadı',
  'artifact exceeds 25 MB preview limit': 'dosya 25 MB önizleme sınırını aşıyor',
  'cannot prune the main project directory; only linked run worktrees can be pruned':
    "ana proje klasörü temizlenemez; yalnızca bağlı çalıştırma worktree'leri temizlenebilir",
  "The prompt is too long to send with the run's handoff context. Keep it under {max} characters.":
    'İstem, çalıştırmanın devretme bağlamıyla birlikte göndermek için çok uzun. {max} karakterin altında tutun.',
  'Emberline restarted before the preview was ready; start it again':
    'Emberline önizleme hazır olmadan yeniden başladı; önizlemeyi yeniden başlatın',
  "the preview's containers are gone (the Docker engine was reset or they were removed); start it again":
    'önizlemenin konteynerleri yok (Docker motoru sıfırlanmış ya da kaldırılmışlar); yeniden başlatın',
  'the approved worktree.yml has no compose preview service, so main has no container preview':
    "onaylı worktree.yml'de compose önizleme servisi yok, bu yüzden main'in konteyner önizlemesi yok",
  'the preview service "{serviceName}" runs in Docker': '"{serviceName}" önizleme servisi Docker\'da çalışır',
  '{message}, but the Docker engine is not reachable: {error}':
    '{message}, ama Docker motoruna ulaşılamıyor: {error}',
  '{message}, but the Docker engine is not reachable': '{message}, ama Docker motoruna ulaşılamıyor',
  '{file} is not in main yet: merge the work that adds it, then start the preview':
    "{file} henüz main'de değil: onu ekleyen işi birleştirin, sonra önizlemeyi başlatın",
  'the Docker engine is not reachable': 'Docker motoruna ulaşılamıyor',
  'the "{name}" container is not running': '"{name}" konteyneri çalışmıyor',
  'the preview container is not running': 'önizleme konteyneri çalışmıyor',
  'add a service with `compose:` and `preview: true` to .emberline/worktree.yml and approve it':
    ".emberline/worktree.yml'e `compose:` ve `preview: true` içeren bir servis ekleyip onaylayın",
  'the refresh after a merge failed: {error}': 'birleştirmeden sonraki yenileme başarısız oldu: {error}',
  'the preview was stopped': 'önizleme durduruldu',
  '{name}, which this project uses, did not start: {error}':
    'Bu projenin kullandığı {name} başlatılamadı: {error}',
  'it was stopped': 'durduruldu',
  'this project is now previewed in another way; start it again':
    'bu proje artık başka bir yolla önizleniyor; yeniden başlatın',
  'its address was given to another preview; restart the preview that uses it instead':
    'adresi başka bir önizlemeye verildi; bunun yerine onu kullanan önizlemeyi yeniden başlatın',
  'main could not be checked out: {error}': "main'in kopyası alınamadı: {error}",
  'the setup command {command} failed': 'kurulum komutu {command} başarısız oldu',
  'the command {command} stopped': '{command} komutu durdu',
  'the command {command} did not answer HTTP on port {port} within {seconds} s; it has to listen on the port in $PORT':
    "{command} komutu {port} portunda {seconds} sn içinde HTTP yanıtı vermedi; $PORT'taki portu dinlemesi gerekir",
  'the runner is not reachable': "runner'a ulaşılamıyor",
  'the preview command is not running': 'önizleme komutu çalışmıyor',
  "this run's worktree is gone": "bu çalıştırmanın worktree'si artık yok",
  'This run is not waiting for an answer.': 'Bu çalıştırma bir yanıt beklemiyor.',
  'An answer is already being sent.': 'Zaten bir yanıt gönderiliyor.',
  'An option is sent on its own. Send your text and files without picking an option.':
    'Bir seçenek tek başına gönderilir. Metninizi ve dosyalarınızı seçenek seçmeden gönderin.',
  'Pick one of the choices of this permission prompt.': 'Bu izin isteminin seçeneklerinden birini seçin.',
  'Answer this permission prompt in the terminal.': 'Bu izin istemini terminalde yanıtlayın.',
  "this run's worktree was removed; start a new run or discard it":
    "bu çalıştırmanın worktree'si kaldırılmış; yeni bir çalıştırma başlatın ya da vazgeçin",
  "Couldn't store {name} in the run's worktree. Try again, or send the answer without it.":
    "{name} çalıştırmanın worktree'sine kaydedilemedi. Yeniden deneyin ya da yanıtı onsuz gönderin.",
  'This question has no open picker any more.': 'Bu sorunun artık açık bir seçicisi yok.',
  'The plan could not be sent back. Answer it in the terminal.':
    'Plan geri gönderilemedi. Terminalde yanıtlayın.',
  "Answer this question by typing; its options can't be picked from here.":
    'Bu soruyu yazarak yanıtlayın; seçenekleri buradan seçilemez.',
  'That option is not offered.': 'Böyle bir seçenek sunulmuyor.',
  'The agent asks something else now. Read it again before you answer.':
    'Ajan artık başka bir şey soruyor. Yanıtlamadan önce yeniden okuyun.',
  'Suggestions are not available.': 'Öneriler kullanılamıyor.',
  'A suggestion is already being written.': 'Zaten bir öneri yazılıyor.',
  'You decide about permissions yourself.': 'İzinlere siz karar verirsiniz.',
  'This project uses only local models, and none is ready.':
    'Bu proje yalnızca yerel modelleri kullanıyor ve hazır olan yok.',
  'Claude Code is not signed in.': 'Claude Code oturumu açık değil.',
  'The runner is not reachable.': "Runner'a ulaşılamıyor.",
  'continued after a hold': 'bekletildikten sonra devam etti',
  'the agent is {state}; send your prompt once it is waiting':
    'ajan şu durumda: {state}; beklemeye geçince isteminizi gönderin',
  'the run has no branch': 'çalıştırmanın dalı yok',
  'nothing holds this run any more': 'bu çalıştırmayı artık bekleten bir şey yok',
  'this run was handed off; its successor continues the work':
    'bu çalıştırma devredilmiş; işe devralan devam ediyor',
  'this run was stopped; start a new run or discard it':
    'bu çalıştırma durdurulmuş; yeni bir çalıştırma başlatın ya da vazgeçin',
  'this run has no agent session to continue; start a new run or discard it':
    'bu çalıştırmada devam edilecek ajan oturumu yok; yeni bir çalıştırma başlatın ya da vazgeçin',
  '{keys} and {count} more': '{keys} ve {count} tane daha',
  'Look at the changes and decide there.': 'Değişikliklere bakıp orada karar verin.',
  'Wait for resolver run {runId}': 'Çözüm çalıştırmasını bekle: {runId}',
  'It merges {mainBranch} into the branch and resolves the conflicts; its finish merges {ticketKey} and moves it to Done.':
    "{mainBranch} dalını bu dalla birleştirip çakışmaları çözer; bitince {ticketKey} birleştirilir ve Bitti'ye taşınır.",
  'It merges {mainBranch} into the branch and resolves the conflicts; its finish merges the ticket and moves it to Done.':
    "{mainBranch} dalını bu dalla birleştirip çakışmaları çözer; bitince görev birleştirilir ve Bitti'ye taşınır.",
  'Wait for the agent': 'Ajanı bekle',
  'It was asked to merge {mainBranch} and resolve the conflicts; its next finish merges the work.':
    'Ajandan {mainBranch} dalını birleştirip çakışmaları çözmesi istendi; bir sonraki bitişinde iş birleştirilir.',
  'Resolve conflicts': 'Çakışmaları çöz',
  'Ask the agent to merge {mainBranch} and resolve the conflicts.':
    'Ajandan {mainBranch} dalını birleştirip çakışmaları çözmesini isteyin.',
  'the merge into {mainBranch} failed: {error}': '{mainBranch} ile birleştirme başarısız oldu: {error}',
  'Try the merge again': 'Yeniden birleştirmeyi dene',
  "A file in the main workspace isn't writable by Emberline's runner, probably because it was changed outside Emberline by another user (such as root). Give it back to the runner's user (uid 1000), then try again.":
    "Ana çalışma alanındaki bir dosyaya Emberline'ın runner'ı yazamıyor; büyük olasılıkla Emberline dışında başka bir kullanıcı (root gibi) değiştirdi. Dosyayı runner'ın kullanıcısına (uid 1000) geri verip yeniden deneyin.",
  'Fix what stopped the merge, then try again; nothing in {mainBranch} was changed.':
    'Birleştirmeyi durduran sorunu giderip yeniden deneyin; {mainBranch} dalında hiçbir şey değişmedi.',
  'the branch merges cleanly into {mainBranch} now': 'dal artık {mainBranch} ile sorunsuz birleşiyor',
  'Merge now': 'Şimdi birleştir',
  'Nothing conflicts with {mainBranch} any more.': 'Artık {mainBranch} ile çakışan bir şey yok.',
  '{mainBranch} moved on ({list}) and {n} file now conflicts: {list2}':
    '{mainBranch} ilerledi ({list}) ve şimdi {n} dosya çakışıyor: {list2}',
  '{mainBranch} moved on ({list}) and {n} files now conflict: {list2}':
    '{mainBranch} ilerledi ({list}) ve şimdi {n} dosya çakışıyor: {list2}',
  '{mainBranch} moved on and {n} file now conflicts: {list}':
    '{mainBranch} ilerledi ve şimdi {n} dosya çakışıyor: {list}',
  '{mainBranch} moved on and {n} files now conflict: {list}':
    '{mainBranch} ilerledi ve şimdi {n} dosya çakışıyor: {list}',
  '{reason}; resolver run {runId} is resolving it now':
    '{reason}; {runId} çözüm çalıştırması şu anda çözüyor',
  '{reason}; the agent is resolving it now': '{reason}; ajan şu anda çözüyor',
  'Ask the agent to merge {mainBranch} and resolve {n} conflict.':
    'Ajandan {mainBranch} dalını birleştirip {n} çakışmayı çözmesini isteyin.',
  'Ask the agent to merge {mainBranch} and resolve {n} conflicts.':
    'Ajandan {mainBranch} dalını birleştirip {n} çakışmayı çözmesini isteyin.',
  'the review by another agent did not come about: {reason}':
    'başka bir ajanın incelemesi yapılamadı: {reason}',
  'the review by another agent did not come about': 'başka bir ajanın incelemesi yapılamadı',
  'The review by another agent failed': 'Başka bir ajanın incelemesi başarısız oldu',
  '{path} was changed since you opened it.': '{path} siz açtıktan sonra değişti.',
  '{path} was deleted since you opened it.': '{path} siz açtıktan sonra silindi.',
  'the checks could not run: {last}': 'kontroller çalıştırılamadı: {last}',
  'the checks failed: {last}': 'kontroller başarısız oldu: {last}',
  '{n} blocking review comment is open': '{n} engelleyici inceleme yorumu açık',
  '{n} blocking review comments are open': '{n} engelleyici inceleme yorumu açık',
  '{key} already added these files ({files} of {of} conflicts).':
    '{key} bu dosyaları zaten ekledi ({of} çakışmadan {files} dosya).',
  'could not compare with {mainBranch}: {error}': '{mainBranch} ile karşılaştırılamadı: {error}',
  'the merge into {mainBranch} conflicted: {list}': '{mainBranch} ile birleştirme çakıştı: {list}',
  'the merge into {mainBranch} failed': '{mainBranch} ile birleştirme başarısız oldu',
  'the checks could not run': 'kontroller çalıştırılamadı',
  'the checks failed': 'kontroller başarısız oldu',
  'Fix the checks': 'Kontrolleri düzelt',
  'Ask the agent to make the checks pass.': 'Ajandan kontrolleri geçirmesini isteyin.',
  'Runs them on this work as it is now. When they pass, the task goes on.':
    'Kontrolleri bu işin şimdiki hâlinde çalıştırır. Geçerlerse görev devam eder.',
  'the bootstrap left .emberline/worktree.yml without setup, build, lint or test commands':
    'başlangıç görevi .emberline/worktree.yml dosyasını kurulum, derleme, lint ya da test komutları olmadan bıraktı',
  "the run's .emberline/worktree.yml is not valid: {first}":
    'çalıştırmanın .emberline/worktree.yml dosyası geçerli değil: {first}',
  "the run's .emberline/worktree.yml is not valid":
    'çalıştırmanın .emberline/worktree.yml dosyası geçerli değil',
  'Fix the file': 'Dosyayı düzelt',
  'Ask the agent to add the commands.': 'Ajandan komutları eklemesini isteyin.',
  'Ask the agent to make .emberline/worktree.yml valid.':
    'Ajandan .emberline/worktree.yml dosyasını geçerli hale getirmesini isteyin.',
  'The file could not be read.': 'Dosya okunamadı.',
  '{n} possible secret in the diff': 'farkta {n} olası gizli bilgi',
  '{n} possible secrets in the diff': 'farkta {n} olası gizli bilgi',
  'possible secrets in the diff': 'farkta olası gizli bilgiler',
  'Remove the secrets': 'Gizli bilgileri kaldır',
  'Ask the agent to take them out of the branch.': 'Ajandan onları daldan çıkarmasını isteyin.',
  'the agent reported blockers: {blockers}': 'ajan engeller bildirdi: {blockers}',
  'the agent reported blockers': 'ajan engeller bildirdi',
  'Answer the blockers': 'Engelleri yanıtla',
  'Write your answer under the quoted blockers.': 'Yanıtınızı alıntılanan engellerin altına yazın.',
  'blocking review comments are open': 'engelleyici inceleme yorumları açık',
  'Address the comments': 'Yorumları ele al',
  'Ask the agent to work through them.': 'Ajandan bunları tek tek ele almasını isteyin.',
  "Apply the audit's request": 'Denetimin isteğini uygula',
  'Ask the agent to address what the code audit found.':
    'Ajandan kod denetiminin bulduklarını ele almasını isteyin.',
  'Fix them': 'Düzelt',
  'Ask the agent to clean up what the quality guard found.':
    'Ajandan kalite korumasının bulduklarını temizlemesini isteyin.',
  'Ask for completion': 'Bitirmesini iste',
  'Ask the agent to report that it is done, or what blocks it.':
    'Ajandan işin bittiğini ya da neyin engellediğini bildirmesini isteyin.',
  'Do the ticket': 'Görevi yap',
  'Ask the agent to do the work, or to say why none is needed.':
    'Ajandan işi yapmasını ya da neden gerekmediğini söylemesini isteyin.',
  'Run the checks again': 'Kontrolleri yeniden çalıştır',
  "Ask the agent to finish its turn again; the ticket's checks and merge then run as usual.":
    'Ajandan turunu yeniden bitirmesini isteyin; görevin kontrolleri ve birleştirmesi sonra her zamanki gibi çalışır.',
  'the code audit asked for changes': 'kod denetimi değişiklik istedi',
  'the quality guard found problems': 'kalite koruması sorunlar buldu',
  'the agent stopped without reporting completion': 'ajan tamamlandığını bildirmeden durdu',
  'the agent ended without changing anything or saying what it did':
    'ajan hiçbir şey değiştirmeden ve ne yaptığını söylemeden sonlandı',
  'the agent ended without changing anything': 'ajan hiçbir şey değiştirmeden sonlandı',
  'Mark done anyway': 'Yine de bitti say',
  'Mark done without merging': 'Birleştirmeden bitti say',
  'The agent changed {list}. Look at the changes and decide there.':
    'Ajan şunları değiştirdi: {list}. Bunlara bakıp orada karar verin.',
  'the check passed, but the agent changed files, which a check should not do':
    'kontrol başarılı ama ajan dosya değiştirdi; bir kontrol bunu yapmamalı',
  'the check passed': 'kontrol başarılı',
  'Move {ticketKey} to Done as finished. There is nothing to merge.':
    "{ticketKey} görevini bitmiş olarak Bitti'ye taşır. Birleştirilecek bir şey yok.",
  'Move the ticket to Done as finished. There is nothing to merge.':
    "Görevi bitmiş olarak Bitti'ye taşır. Birleştirilecek bir şey yok.",
  'Move the ticket to Done without merging; the branch is kept until the next cleanup.':
    "Görevi birleştirmeden Bitti'ye taşır; dal bir sonraki temizliğe kadar kalır.",
  'Move {ticketKey} to Done as not needed. Nothing is merged, and the branch is kept until the next cleanup.':
    "{ticketKey} görevini gerekmiyor diye Bitti'ye taşır. Hiçbir şey birleştirilmez ve dal bir sonraki temizliğe kadar kalır.",
  'Move the ticket to Done as not needed. Nothing is merged, and the branch is kept until the next cleanup.':
    "Görevi gerekmiyor diye Bitti'ye taşır. Hiçbir şey birleştirilmez ve dal bir sonraki temizliğe kadar kalır.",
  'Close as not needed': 'Gerekmiyor diye kapat',
  "Emberline was updated while this ticket's checks ran, so they did not finish":
    'bu görevin kontrolleri çalışırken Emberline güncellendi, bu yüzden bitmediler',
  'the ticket is held for a person': 'görev bir kişi için bekletiliyor',
  'the preview could not be taken down: its containers may still be running; stop it again':
    'önizleme kaldırılamadı: konteynerleri hâlâ çalışıyor olabilir; yeniden durdurun',
  'The agent is finishing its turn; try again in a moment.':
    'Ajan turunu bitiriyor; birazdan yeniden deneyin.',
  'this run was stopped': 'bu çalıştırma durdurulmuş',
  'this run was already handed off': 'bu çalıştırma zaten devredilmiş',
  'a {state} run cannot be handed off': '{state} durumundaki çalıştırma devredilemez',
  "Connect this project's repository in Project settings → Repository to push with a forge account.":
    "Git hesabıyla push yapmak için bu projenin deposunu Proje ayarları → Depo'da bağlayın.",
  'the agent never got a terminal': 'ajan hiç terminal almadı',
  'only a finished or failed run can be dismissed':
    'yalnızca bitmiş ya da başarısız bir çalıştırma kapatılabilir',
  'OpenCode works with a model on your own server, and none is ready. Connect one in Settings, under Local models.':
    'OpenCode kendi sunucunuzdaki bir modelle çalışır ve hazır olan yok. Ayarlar, Yerel modeller altında bir tane bağlayın.',
  'run is {state}, not queued': 'çalıştırma sırada değil, şu durumda: {state}',
  'this run was stopped; start a new run': 'bu çalıştırma durdurulmuş; yeni bir çalıştırma başlatın',
  'this run was handed off to run {handedOffTo}; continue that one':
    'bu çalıştırma {handedOffTo} çalıştırmasına devredilmiş; onunla devam edin',
  'the worktree is still being set up; the agent starts once setup is done':
    'worktree hâlâ hazırlanıyor; kurulum bitince ajan başlar',
  'the agent is {state}; continue it once it is waiting':
    'ajan şu durumda: {state}; beklemeye geçince devam ettirin',
  'no session': 'oturum yok',
  'this run has no agent session to resume; start a new run':
    'bu çalıştırmada sürdürülecek ajan oturumu yok; yeni bir çalıştırma başlatın',
  'the session ended': 'oturum sona erdi',
  'the run is {state} now': 'çalıştırma artık şu durumda: {state}',
  'Took over from {routeName}: {reason}': '{routeName} ajanından devraldı: {reason}',
  'Handed off to {routeName}: {reason}': '{routeName} ajanına devredildi: {reason}',
  'no such route': 'böyle bir yönlendirme yok',
  'Starting on {routeName} because the agent chosen first cannot take work now':
    '{routeName} ile başlıyor, çünkü ilk seçilen ajan şu anda iş alamıyor',
  'Claude Code is not signed in. Log in under Settings → Agents or add an Anthropic API key there, then start the run again.':
    "Claude Code oturumu açık değil. Ayarlar → Ajanlar'da oturum açın ya da bir Anthropic API anahtarı ekleyin, sonra çalıştırmayı yeniden başlatın.",
  'the whole setup may take {SETUP_TOTAL_MS} min': 'kurulumun tamamı en çok {SETUP_TOTAL_MS} dk sürebilir',
  'Could not install {manager} {version} for setup': 'Kurulum için {manager} {version} yüklenemedi',
  '{localModelName} can no longer be used by {displayName}. Test the server in Settings, under Local models, or move the run to another agent.':
    '{displayName} artık {localModelName} modelini kullanamıyor. Sunucuyu Ayarlar, Yerel modeller altında deneyin ya da çalıştırmayı başka bir ajana taşıyın.',
  'This project uses only local models, and {displayName} would use one in the cloud. Move the run to a local model.':
    'Bu proje yalnızca yerel modelleri kullanıyor, {displayName} ise buluttaki bir modeli kullanırdı. Çalıştırmayı yerel bir modele taşıyın.',
  "{displayName} does not list the model {unresolved}; the run uses {displayName2}'s default model.":
    '{displayName}, {unresolved} modelini listelemiyor; çalıştırma varsayılan modeli kullanıyor.',
  'Temporary provider error; retrying in {minutes} min (attempt {attempt}/{max}): {reason}':
    'Geçici sağlayıcı hatası; {minutes} dk sonra yeniden denenecek (deneme {attempt}/{max}): {reason}',
  'Gave up after {attempts} automatic retries: {reason}':
    '{attempts} otomatik denemeden sonra vazgeçildi: {reason}',
  'this run has no preview: the approved worktree.yml has no preview service and package.json no dev, start or preview script':
    "bu çalıştırmanın önizlemesi yok: onaylı worktree.yml'de önizleme servisi, package.json'da dev, start ya da preview betiği yok",
  'run not found': 'çalıştırma bulunamadı',
  'the run has ended': 'çalıştırma sona erdi',
  'the agent session has ended; start a new run': 'ajan oturumu sona erdi; yeni bir çalıştırma başlatın',
  'The agent is being continued already.': 'Ajan zaten devam ettiriliyor.',
  'the clean-up is removing this run; start a new run':
    'temizlik bu çalıştırmayı kaldırıyor; yeni bir çalıştırma başlatın',
  'this run was handed off; continue that one': 'bu çalıştırma devredildi; devralanla devam edin',
  'the agent is still starting; send your prompt once it is ready':
    'ajan hâlâ başlıyor; hazır olunca isteminizi gönderin',
  'the agent is {state}; not interrupting it': 'ajan şu durumda: {state}; kesilmiyor',
  'the agent has not started yet; it is queued': 'ajan henüz başlamadı; sırada',
  'no agent session to continue; start a new run':
    'devam edilecek ajan oturumu yok; yeni bir çalıştırma başlatın',
  'no changes were asked for on this run yet': 'bu çalıştırmada henüz değişiklik istenmedi',
  'stop the active run before pruning its worktree':
    "worktree'sini temizlemeden önce çalışan çalıştırmayı durdurun",
  'this run is waiting for its quota and will resume in this worktree; stop it first':
    "bu çalıştırma kotasını bekliyor ve bu worktree'de devam edecek; önce durdurun",
  'run {id} still works in this worktree': "{id} çalıştırması hâlâ bu worktree'de çalışıyor",
  "This worktree's build outputs were archived for run {other}, which is removing it.":
    "Bu worktree'nin derleme çıktıları, onu kaldıran {other} çalıştırması için arşivlendi.",
  "Run {other} is removing this worktree; its build outputs could not all be archived first (that run's timeline says why).":
    "{other} çalıştırması bu worktree'yi kaldırıyor; derleme çıktılarının hepsi önce arşivlenemedi (nedeni o çalıştırmanın zaman çizelgesinde).",
  'worktree removed': 'worktree kaldırıldı',
  'the Docker engine is not reachable: {why}': 'Docker motoruna ulaşılamıyor: {why}',
  '{name} is a leftover: remove it instead': '{name} bir kalıntı: bunun yerine kaldırın',
  'use Remove: a stopped leftover keeps its volumes and the cleanup can no longer find it':
    "Kaldır'ı kullanın: durdurulan bir kalıntı birimlerini korur ve temizlik onu artık bulamaz",
  'docker compose down failed for {name}': '{name} için docker compose down başarısız oldu',
  'The agent of {ticketKey} is running and may be using it.':
    '{ticketKey} ajanı çalışıyor ve bunu kullanıyor olabilir.',
  'docker compose logs failed ({reason})': 'docker compose logs başarısız oldu ({reason})',
  'a cleanup is running; try again when it finished': 'bir temizlik çalışıyor; bitince yeniden deneyin',
  'not a compose project Emberline made': "Emberline'ın oluşturduğu bir compose projesi değil",
  'the Docker engine is off': 'Docker motoru kapalı',
  'no free preview port in {first}-{last}; stop another preview':
    '{first}-{last} aralığında boş önizleme portu yok; başka bir önizlemeyi durdurun',
  'the "{service}" container is not running': '"{service}" konteyneri çalışmıyor',
  'worktree directory does not exist (was it pruned?)': 'worktree klasörü yok (temizlendi mi?)',
  "this run's worktree is being removed; it cannot start a preview":
    "bu çalıştırmanın worktree'si kaldırılıyor; önizleme başlatamaz",
  '{file} not found in this worktree, and there is no command to preview instead':
    "bu worktree'de {file} bulunamadı ve onun yerine önizlenecek bir komut yok",
  '{file} not found yet — previewing {name}': '{file} henüz bulunamadı — {name} önizleniyor',
  '{file} not found yet — previewing the detected dev command':
    '{file} henüz bulunamadı — algılanan geliştirme komutu önizleniyor',
  'Preview :{port} · {branch}': 'Önizleme :{port} · {branch}',
  'docker compose down failed for the preview of {id}':
    '{id} önizlemesi için docker compose down başarısız oldu',
  'An unattended run stalled and nobody looked at it for {minutesOf} minutes; it was stopped':
    'Başında kimse olmayan bir çalıştırma takıldı ve {minutesOf} dakika boyunca kimse bakmadı; durduruldu',
  'An unattended run waited on a permission prompt for {minutesOf} minutes and was stopped':
    'Başında kimse olmayan bir çalıştırma {minutesOf} dakika boyunca bir izin isteminde bekledi ve durduruldu',
  '{agentName} is not installed on the runner. Install it in Settings, or continue with another agent.':
    "{agentName} runner'da kurulu değil. Ayarlar'dan kurun ya da başka bir ajanla devam edin.",
  '{agentName} stopped with exit code {exitCode}.': '{agentName} {exitCode} çıkış koduyla durdu.',
  'Nobody answered in time, so it was stopped.': 'Kimse zamanında yanıtlamadı, bu yüzden durduruldu.',
  'Its session ended when the runner restarted.': 'Runner yeniden başlayınca oturumu sona erdi.',
  '{model} gave none': '{model} neden belirtmedi',
  'The local model could not suggest an answer: {reason}': 'Yerel model bir yanıt öneremedi: {reason}',
  'The suggestion took too long. Write the answer yourself or try again.':
    'Öneri çok uzun sürdü. Yanıtı kendiniz yazın ya da yeniden deneyin.',
  'Claude could not suggest an answer: {reason}': 'Claude bir yanıt öneremedi: {reason}',
  'Claude could not suggest an answer.': 'Claude bir yanıt öneremedi.',
  'copy failed: {message}': 'kopyalama başarısız oldu: {message}',
  'This worktree has uncommitted changes that pruning would delete.':
    "Bu worktree'de temizlemenin sileceği commit edilmemiş değişiklikler var.",
  'This worktree has commits that are not in {branch} yet. Merge the branch first, or prune anyway.':
    "Bu worktree'de henüz {branch} dalında olmayan commit'ler var. Önce dalı birleştirin ya da yine de temizleyin.",
  'a {state} run cannot be handed off; only a waiting, failed or limited one':
    '{state} durumundaki çalıştırma devredilemez; yalnızca bekleyen, başarısız ya da limite takılan devredilir',
  "this run's worktree was removed; start a new run instead":
    "bu çalıştırmanın worktree'si kaldırılmış; onun yerine yeni bir çalıştırma başlatın",
  'handed off by you': 'siz devrettiniz',
  '{agent} cannot run with credential {credential}': '{agent}, {credential} kimlik bilgisiyle çalışamaz',
  '{routeName} is not ready. Test it in Settings, under Local models.':
    '{routeName} hazır değil. Ayarlar, Yerel modeller altında deneyin.',
  '{routeName} needs an API key; none is saved': '{routeName} bir API anahtarı istiyor; kayıtlı anahtar yok',
  'That server does not answer at the moment.': 'Bu sunucu şu anda yanıt vermiyor.',
  '{routeName} is out of quota too': '{routeName} kotası da dolmuş',
  '{name} cannot be used. {reason}': '{name} kullanılamıyor. {reason}',
  'usage limit reached': 'kullanım limitine ulaşıldı',
  'Skipped {routeName}: its server does not offer it': '{routeName} atlandı: sunucusu onu sunmuyor',
  'Skipped {routeName}: no API key saved': '{routeName} atlandı: kayıtlı API anahtarı yok',
  "Emberline can't read its stored secrets: the secrets key changed or is missing.":
    'Emberline kayıtlı gizli bilgilerini okuyamıyor: gizli bilgi anahtarı değişmiş ya da yok.',
  'If the key is lost, start once with EMBERLINE_FORGET_SECRETS=1 to clear the secrets it cannot read.':
    'Anahtar kaybolduysa, okuyamadığı gizli bilgileri temizlemek için bir kez EMBERLINE_FORGET_SECRETS=1 ile başlatın.',
  'a stored secret is damaged': 'kayıtlı bir gizli bilgi bozulmuş',
  'Anthropic API Key (`sk-ant-...`)': 'Anthropic API anahtarı (`sk-ant-...`)',
  'Remove the hardcoded Anthropic key and read `process.env.ANTHROPIC_API_KEY` at runtime.':
    'Koda yazılmış Anthropic anahtarını kaldırın ve çalışırken `process.env.ANTHROPIC_API_KEY` okuyun.',
  'Remove the hardcoded `sk-...` secret key and read it from `process.env.OPENAI_API_KEY` or environment config.':
    'Koda yazılmış `sk-...` gizli anahtarını kaldırın ve `process.env.OPENAI_API_KEY` ya da ortam yapılandırmasından okuyun.',
  'Google / Gemini API Key (`AIza...`)': 'Google / Gemini API anahtarı (`AIza...`)',
  'Remove the hardcoded Google/Gemini API key and read `process.env.GEMINI_API_KEY` at runtime.':
    'Koda yazılmış Google/Gemini API anahtarını kaldırın ve çalışırken `process.env.GEMINI_API_KEY` okuyun.',
  'Revoke/remove the hardcoded GitHub token and use `process.env.GITHUB_TOKEN`.':
    "Koda yazılmış GitHub token'ını iptal edip kaldırın ve `process.env.GITHUB_TOKEN` kullanın.",
  'Remove the hardcoded GitLab token and use `process.env.GITLAB_TOKEN`.':
    "Koda yazılmış GitLab token'ını kaldırın ve `process.env.GITLAB_TOKEN` kullanın.",
  'Remove hardcoded AWS credentials and load via `AWS_ACCESS_KEY_ID` / IAM roles.':
    'Koda yazılmış AWS kimlik bilgilerini kaldırın ve `AWS_ACCESS_KEY_ID` / IAM rolleriyle yükleyin.',
  'Slack Bot/User Token (`xox...`)': "Slack bot/kullanıcı token'ı (`xox...`)",
  'Remove the hardcoded Slack token and load via `process.env.SLACK_BOT_TOKEN`.':
    "Koda yazılmış Slack token'ını kaldırın ve `process.env.SLACK_BOT_TOKEN` ile yükleyin.",
  'Stripe Live/Test Secret Key': 'Stripe canlı/test gizli anahtarı',
  'Remove the hardcoded Stripe secret key and load via `process.env.STRIPE_SECRET_KEY`.':
    'Koda yazılmış Stripe gizli anahtarını kaldırın ve `process.env.STRIPE_SECRET_KEY` ile yükleyin.',
  'Private Cryptographic Key Header (PEM)': 'Özel şifreleme anahtarı başlığı (PEM)',
  'Never commit private keys into the repository. Load private key material from an external secret mount or env variable.':
    'Özel anahtarları depoya asla commit etmeyin. Özel anahtarı harici bir gizli bilgi biriminden ya da ortam değişkeninden yükleyin.',
  'route not found': 'yol bulunamadı',
  'the host name is not valid': 'sunucu adı geçerli değil',
  'the port must be a number from 1 to 65535': 'port 1 ile 65535 arasında bir sayı olmalı',
  'the host key is not valid': 'sunucu anahtarı geçerli değil',
  'the host key is not a valid {keyType} key': 'sunucu anahtarı geçerli bir {keyType} anahtarı değil',
  '{where} uses the {keyType} host key Emberline ships; there is nothing to trust':
    '{where}, Emberline ile gelen {keyType} sunucu anahtarını kullanıyor; güvenilecek bir şey yok',
  '{where} has pinned host keys and this is not one of them; it cannot be trusted':
    '{where} için sabitlenmiş sunucu anahtarları var ve bu onlardan biri değil; güvenilemez',
  'another host key is trusted for {where}; remove it in Settings first':
    "{where} için başka bir sunucu anahtarına güveniliyor; önce onu Ayarlar'dan kaldırın",
  'Emberline reaches an ssh address with its SSH key only by host name, such as git@host:owner/repo.git or ssh://git@host:2222/owner/repo.git (an IPv6 address is not supported).':
    'Emberline bir ssh adresine SSH anahtarıyla yalnızca sunucu adıyla ulaşır; örneğin git@host:owner/repo.git ya da ssh://git@host:2222/owner/repo.git (IPv6 adresi desteklenmez).',
  'an agent is still working on {key}': 'bir ajan hâlâ {key} üzerinde çalışıyor',
  '{key} has a run branch; accept it from its drawer so its work merges':
    '{key} için bir çalıştırma dalı var; işinin birleşmesi için onu kendi panelinden kabul edin',
  'no ticket "{ref}" in this project': 'bu projede "{ref}" görevi yok',
  'resolving merge conflicts': 'birleştirme çakışmaları çözülüyor',
  'a ticket cannot depend on itself, directly or through other tickets':
    'bir görev, doğrudan ya da başka görevler üzerinden kendisine bağlı olamaz',
  '#{number} does not match the selected issue': '#{number} seçilen issue ile eşleşmiyor',
  'connect the forge first: {message}': 'önce git hesabını bağlayın: {message}',
  'A ticket run failed before it got to work; the factory paused — fix the cause and turn on Start ready tasks automatically':
    'Bir görev çalıştırması işe başlayamadan başarısız oldu; fabrika duraklatıldı — nedeni giderip "Hazır görevleri otomatik başlat" ayarını açın',
  '{inARow} ticket runs failed in a row; the factory paused — fix the cause and turn on Start ready tasks automatically':
    'Art arda {inARow} görev çalıştırması başarısız oldu; fabrika duraklatıldı — nedeni giderip "Hazır görevleri otomatik başlat" ayarını açın',
  '{count} ticket dependency applied': '{count} görev bağımlılığı uygulandı',
  '{count} ticket dependencies applied': '{count} görev bağımlılığı uygulandı',
  'an agent is still working on {key}; stop its run first':
    'bir ajan hâlâ {key} üzerinde çalışıyor; önce çalıştırmasını durdurun',
  'this ticket already has a running agent': 'bu görevde zaten çalışan bir ajan var',
  'the run is waiting for its quota — stop it or wait':
    'çalıştırma kotasını bekliyor — durdurun ya da bekleyin',
  'the run is still working — stop it or wait': 'çalıştırma hâlâ çalışıyor — durdurun ya da bekleyin',
  'no agent session to continue for this ticket; start a new run':
    'bu görev için devam edilecek ajan oturumu yok; yeni bir çalıştırma başlatın',
  'no such ticket': 'böyle bir görev yok',
  '{name} cannot be used.': '{name} kullanılamıyor.',
  'Installed {name} {version} for setup': 'Kurulum için {name} {version} yüklendi',
  'Firmware builds, uploads and serial monitor for ESP32, Arduino, STM32 and RP2040 (pio).':
    'ESP32, Arduino, STM32 ve RP2040 için firmware derleme, yükleme ve seri monitör (pio).',
  'Java and Kotlin projects with Maven or Gradle, such as Spring Boot services (java, mvn).':
    'Maven ya da Gradle kullanan Java ve Kotlin projeleri, örneğin Spring Boot servisleri (java, mvn).',
  '~350 MB, plus the packages of each project': '~350 MB, ayrıca her projenin paketleri',
  'C#, F# and Visual Basic: services, libraries and tests (dotnet).':
    'C#, F# ve Visual Basic: servisler, kütüphaneler ve testler (dotnet).',
  '~650 MB, plus the packages of each project': '~650 MB, ayrıca her projenin paketleri',
  '~100 MB, plus each board platform on first build': '~100 MB, ayrıca ilk derlemede her kart platformu',
  'APK builds for Android, Capacitor, React Native / Expo and Flutter projects (gradle, adb).':
    'Android, Capacitor, React Native / Expo ve Flutter projeleri için APK derlemeleri (gradle, adb).',
  '~800 MB; Gradle adds the NDK and other platforms on demand (up to ~3 GB)':
    "~800 MB; Gradle gerektikçe NDK'yı ve diğer platformları ekler (en çok ~3 GB)",
  'Flutter and Dart for web, Linux desktop and (with the Android SDK) APK builds.':
    'Web, Linux masaüstü ve (Android SDK ile) APK derlemeleri için Flutter ve Dart.',
  "Espressif's QEMU: run, flash and read ESP32 / ESP32-S3 / ESP32-C3 firmware without a board.":
    "Espressif'in QEMU'su: ESP32 / ESP32-S3 / ESP32-C3 firmware'ini kart olmadan çalıştırın, yükleyin ve okuyun.",
  'timed out after {round}s': '{round} sn sonra zaman aşımına uğradı',
  '{label} CLI install is still running; wait for it to finish':
    '{label} CLI hâlâ kuruluyor; bitmesini bekleyin',
  '{label} CLI {note} is still running; wait for it to finish':
    '{label} CLI {note} işlemi hâlâ sürüyor; bitmesini bekleyin',
  'CLI {note} failed for {label}: {details}': '{label} için CLI {note} işlemi başarısız oldu: {details}',
  install: 'kurulum',
  update: 'güncelleme',
  uninstall: 'kaldırma',
  'no MCP server run through npx with that id': 'bu kimlikle npx üzerinden çalışan MCP sunucusu yok',
  'could not clear the npx cache: {stderr}': 'npx önbelleği temizlenemedi: {stderr}',
  ' (a private repository needs a GitHub token)': " (özel depo bir GitHub token'ı ister)",
  ' (check the GitHub token)': " (GitHub token'ını kontrol edin)",
  'GitHub answered {n}{hint}': 'GitHub {n} yanıtını verdi{hint}',
  'No releases published yet': 'Henüz yayımlanmış sürüm yok',
  'Could not reach GitHub: {message}': "GitHub'a ulaşılamadı: {message}",
  'Pinned to {spec}': '{spec} sürümüne sabitlenmiş',
  'Pinned by Emberline {version}; reinstall after updating Emberline to get its version':
    "Emberline {version} tarafından sabitlenmiş; onun sürümünü almak için Emberline'ı güncelledikten sonra yeniden kurun",
  "Google's release server answered {status}": "Google'ın sürüm sunucusu {status} yanıtını verdi",
  "Google's release server gave no version": "Google'ın sürüm sunucusu sürüm bildirmedi",
  'Could not read the list of releases: {message}': 'Sürüm listesi okunamadı: {message}',
  'Emberline knows no release of this SDK. Check for updates first.':
    "Emberline bu SDK'nın bir sürümünü bilmiyor. Önce güncellemeleri kontrol edin.",
  'npm registry answered {status}': 'npm kayıt deposu {status} yanıtını verdi',
  'npm registry gave no version': 'npm kayıt deposu sürüm bildirmedi',
  'PyPI gave no version': 'PyPI sürüm bildirmedi',
  'Not downloaded yet; the first start fetches the latest':
    'Henüz indirilmedi; ilk başlatma en yenisini alır',
  "The main workspace's HEAD has no compose file (compose.yaml, compose.yml, docker-compose.yaml or docker-compose.yml).":
    "Ana çalışma alanının HEAD'inde compose dosyası yok (compose.yaml, compose.yml, docker-compose.yaml ya da docker-compose.yml).",
  'The approved worktree.yml already previews a container.':
    'Onaylı worktree.yml zaten bir konteyner önizliyor.',
  'The worktree.yml on main is not the approved one. Review it under worktree.yml below first.':
    "main'deki worktree.yml onaylı olan değil. Önce aşağıdaki worktree.yml bölümünde gözden geçirin.",
  'The Docker engine is not reachable: {error}': 'Docker motoruna ulaşılamıyor: {error}',
  'The Docker engine is not reachable': 'Docker motoruna ulaşılamıyor',
  "git could not read the main workspace's HEAD: {error}":
    "git, ana çalışma alanının HEAD'ini okuyamadı: {error}",
  '.emberline/worktree.yml changed on main since the preview was shown. Reload to see the current version.':
    ".emberline/worktree.yml, önizleme gösterildikten sonra main'de değişti. Güncel sürümü görmek için yeniden yükleyin.",
  'The container preview cannot be set up now.': 'Konteyner önizlemesi şu anda ayarlanamıyor.',
  "HEAD's compose file is now {file}. Reload to see it.":
    "HEAD'in compose dosyası artık {file}. Görmek için yeniden yükleyin.",
  '"{service}" is not a service in {file}.': '"{service}", {file} içinde bir servis değil.',
  'content is larger than {MAX_WORKTREE_YML_BYTES} KB': "içerik {MAX_WORKTREE_YML_BYTES} KB'tan büyük",
  'worktree.yml with the container preview would not be valid':
    'worktree.yml konteyner önizlemesiyle geçerli olmazdı',
  '.emberline/worktree.yml is not valid': '.emberline/worktree.yml geçerli değil',
  'The project folder is not a git repository, so the file cannot be committed. Run git init in the folder, then save again.':
    'Proje klasörü bir git deposu değil, bu yüzden dosya commit edilemez. Klasörde git init çalıştırıp yeniden kaydedin.',
  'The main workspace is not on a branch, so the file cannot be committed. Check out a branch, then save again.':
    'Ana çalışma alanı bir dalda değil, bu yüzden dosya commit edilemez. Bir dalı checkout edip yeniden kaydedin.',
  'The approved .emberline/worktree.yml changed since the preview was shown. Reload to see the current version.':
    'Onaylı .emberline/worktree.yml, önizleme gösterildikten sonra değişti. Güncel sürümü görmek için yeniden yükleyin.',
  'cannot read .emberline/worktree.yml from HEAD: {error}':
    ".emberline/worktree.yml HEAD'den okunamıyor: {error}",
  '.emberline/worktree.yml changed on main since the editor opened. Reload to edit the current version.':
    ".emberline/worktree.yml, düzenleyici açıldıktan sonra main'de değişti. Güncel sürümü düzenlemek için yeniden yükleyin.",
  'The main workspace has uncommitted changes to .emberline/worktree.yml. Commit or discard them, then save again.':
    'Ana çalışma alanında .emberline/worktree.yml dosyasında commit edilmemiş değişiklikler var. Onları commit edin ya da silin, sonra yeniden kaydedin.',
  'Git could not commit .emberline/worktree.yml: {replace}. The file on main is unchanged and nothing was approved.':
    "Git .emberline/worktree.yml dosyasını commit edemedi: {replace}. main'deki dosya değişmedi ve hiçbir şey onaylanmadı.",
  'missing in the main workspace': 'ana çalışma alanında yok',
  '{parts} is a symbolic link': '{parts} sembolik bağlantı',
  'not a file or directory': 'dosya ya da klasör değil',
  'must stay inside the main workspace': 'ana çalışma alanının içinde kalmalı',
  '{parts} is a symbolic link in the worktree': "{parts} worktree'de sembolik bağlantı",
  'already exists in the worktree': "worktree'de zaten var",
  '{parts} is not a directory in the worktree': "{parts} worktree'de bir klasör değil",
  'more than {maxEntries} files and directories': '{maxEntries} dosya ve klasörden fazla',
  'larger than {maxBytes} MB': "{maxBytes} MB'tan büyük",
  'the main workspace or the worktree is missing': 'ana çalışma alanı ya da worktree yok',
  'must not touch .git': ".git'e dokunmamalı",
  'cannot tell whether HEAD removed .emberline/worktree.yml: {headError}':
    "HEAD'in .emberline/worktree.yml dosyasını kaldırıp kaldırmadığı anlaşılamıyor: {headError}",
  'HEAD still has .emberline/worktree.yml (or one that cannot be read); there is no removal to approve':
    "HEAD'de hâlâ .emberline/worktree.yml var (ya da okunamıyor); onaylanacak bir kaldırma yok",
  'nothing is approved': 'onaylanmış bir şey yok',
  'the main workspace has no committed .emberline/worktree.yml':
    'ana çalışma alanında commit edilmiş .emberline/worktree.yml yok',
  '.emberline/worktree.yml changed in HEAD since it was reviewed; review it again':
    ".emberline/worktree.yml gözden geçirildikten sonra HEAD'de değişti; yeniden gözden geçirin",
  '.emberline/worktree.yml is invalid: {errors}': '.emberline/worktree.yml geçersiz: {errors}',
  '{rel} is a symbolic link': '{rel} sembolik bağlantı',
  '{rel} is inside a linked directory': '{rel} bağlantılı bir klasörün içinde',
  '{rel} is not a regular file': '{rel} normal bir dosya değil',
  '{rel} cannot be read': '{rel} okunamıyor',
  '{rel} is missing: this ticket asks for the setup, build, lint and test commands and the preview service.':
    '{rel} yok: bu görev kurulum, derleme, lint ve test komutlarını ve önizleme servisini istiyor.',
  '{rel} has no setup, services or checks: this ticket asks for the setup, build, lint and test commands and the preview service.':
    '{rel} içinde kurulum, servis ya da kontrol yok: bu görev kurulum, derleme, lint ve test komutlarını ve önizleme servisini istiyor.',
  'invalid file': 'geçersiz dosya',
  'Write an answer or attach a file.': 'Bir yanıt yazın ya da dosya ekleyin.',
  'signed out: Emberline now ties each sign-in to this browser':
    'oturum kapandı: Emberline artık her oturumu bu tarayıcıya bağlıyor',
  'use at most 100 characters': 'en çok 100 karakter kullanın',
  'use no line breaks, < or >': 'satır sonu, < ya da > kullanmayın',
  'use at most 254 characters': 'en çok 254 karakter kullanın',
  'enter an email address such as factory@example.com': 'factory@example.com gibi bir e-posta adresi girin',
  'branch names may contain letters, digits, ".", "_", "/" and "-"':
    'dal adları harf, rakam, ".", "_", "/" ve "-" içerebilir',
  'not a valid git branch name': 'geçerli bir git dal adı değil',
  'The Docker engine is turned off (EMBERLINE_DOCKER_ENGINE=0 in .env). Remove that line and restart to turn it on.':
    'Docker motoru kapalı (.env içinde EMBERLINE_DOCKER_ENGINE=0). Açmak için o satırı kaldırıp yeniden başlatın.',
  'No Docker engine is configured. With the published images, use the current deploy/compose.yaml (0.3.5 or later), which starts it.':
    'Docker motoru yapılandırılmamış. Yayımlanmış imajlarla, onu başlatan güncel deploy/compose.yaml dosyasını (0.3.5 ya da sonrası) kullanın.',
  'The Docker engine has not answered yet; try again in a moment.':
    'Docker motoru henüz yanıt vermedi; birazdan yeniden deneyin.',
  "If this host can't run it (privileged containers, overlay), set EMBERLINE_DOCKER_ENGINE=0.":
    'Bu bilgisayar onu çalıştıramıyorsa (ayrıcalıklı konteynerler, overlay) EMBERLINE_DOCKER_ENGINE=0 ayarlayın.',
  'Playwright Live Browser (CDP)': 'Playwright canlı tarayıcı (CDP)',
  'Connects agents to the shared Chromium CDP instance (127.0.0.1:9222) for live visual QA, DOM snapshots, and interactive click/type testing.':
    'Canlı görsel QA, DOM görüntüleri ve etkileşimli tıklama/yazma testleri için ajanları ortak Chromium CDP örneğine (127.0.0.1:9222) bağlar.',
  'Fetches up-to-date, version-accurate official documentation and code examples for npm/PyPI/Crate packages to eliminate hallucinated APIs.':
    "Uydurma API'leri önlemek için npm/PyPI/Crate paketlerinin güncel, sürüme uygun resmî belgelerini ve kod örneklerini getirir.",
  'Sequential Thinking & Deep Planner': 'Sıralı düşünme ve derin planlayıcı',
  'Provides structured multi-step reasoning and hypothesis revision tools for complex system architecture and root-cause debugging.':
    'Karmaşık sistem mimarisi ve kök neden bulma için yapılandırılmış, çok adımlı akıl yürütme ve varsayım gözden geçirme araçları sağlar.',

  'Queries GitHub issues, pull requests, workflow runs, and code search via GITHUB_PERSONAL_ACCESS_TOKEN.':
    "GITHUB_PERSONAL_ACCESS_TOKEN ile GitHub issue'larını, pull request'leri, workflow çalıştırmalarını ve kod aramasını sorgular.",
  'Enforces intentional design tokens, tabular numerals, keyboard navigation, responsive density, and bans generic AI purple-gradient templates.':
    'Bilinçli tasarım değişkenleri, tablo rakamları, klavyeyle gezinme ve duyarlı yoğunluk ister; sıradan yapay zekâ mor geçiş şablonlarını yasaklar.',
  'Strict Type-Safety & Boundary Validation Skill': 'Katı tip güvenliği ve sınır doğrulama becerisi',
  'For projects that use TypeScript: mandates end-to-end type inference, Zod schema validation at API/IO boundaries, discriminated unions, and zero `any` casts.':
    'TypeScript kullanan projeler için: uçtan uca tip çıkarımı, API/IO sınırlarında Zod doğrulaması, ayrık birleşimler ve sıfır `any` dönüşümü ister.',
  'Enforces parameterized queries, path-traversal prevention, CSRF/auth checks, and blocks hardcoded credentials.':
    'Parametreli sorgular, yol aşımı önleme ve CSRF/yetki kontrolleri ister; koda yazılmış kimlik bilgilerini engeller.',
  'Playwright Live Browser Verification Skill': 'Playwright canlı tarayıcı doğrulama becerisi',
  'Guides QA and UI engineers to verify rendered DOM states, console errors, and interactive flows in the live browser.':
    'QA ve UI mühendislerine DOM durumlarını, konsol hatalarını ve etkileşimli akışları canlı tarayıcıda doğrulamada yol gösterir.',
  'Playtest started, for 45 seconds': 'Oyun testi başladı, 45 saniye sürecek',
  'Playtest stopped': 'Oyun testi durduruldu',
  'Playtest finished: {steps} steps, {errors} console errors':
    'Oyun testi bitti: {steps} adım, {errors} konsol hatası',
  'Stopped by user': 'Kullanıcı durdurdu',
  'Tab closed': 'Sekme kapandı',
  'Project removed': 'Proje kaldırıldı',
  'Went back to the app': 'Uygulamaya geri dönüldü',
  'Clicked "{label}"': '"{label}" tıklandı',
  'Typed "{text}" into "{label}"': '"{label}" alanına "{text}" yazıldı',
  'Filled in "{label}"': '"{label}" dolduruldu',
  'Chose "{value}" in "{label}"': '"{label}" alanında "{value}" seçildi',
  'Scrolled down': 'Aşağı kaydırıldı',
  'Used everything on this page, starting over': 'Bu sayfadaki her şey denendi, baştan başlanıyor',
  'Played with Space, the arrow keys and clicks. Score: {score}':
    'Boşluk, ok tuşları ve tıklamalarla oynandı. Skor: {score}',
  'Played with Space, the arrow keys and clicks': 'Boşluk, ok tuşları ve tıklamalarla oynandı',
  'Closed the message "{text}"': '"{text}" iletisi kapatıldı',
  'Auto-Interact is running for another project.': 'Otomatik etkileşim başka bir proje için çalışıyor.',
  'Classic token: repo. Fine-grained token: Contents, Pull requests and Issues read/write, and Administration write to create repositories. Actions and Commit statuses read to see failed checks.':
    'Klasik token: repo. Ayrıntılı token: Contents, Pull requests ve Issues okuma/yazma; depo oluşturmak için Administration yazma. Başarısız kontrolleri görmek için Actions ve Commit statuses okuma.',
  'Scopes: write:repository, write:issue, and write:user to create repositories under your user.':
    'Kapsamlar: write:repository, write:issue ve kendi kullanıcınız altında depo oluşturmak için write:user.',
  'a label is required when issue sync is enabled': 'issue eşitleme açıkken bir etiket gerekir',
  'llama.cpp server': 'llama.cpp sunucusu',
  'Another OpenAI-compatible server': 'OpenAI uyumlu başka bir sunucu',
  'The description can have up to 12,000 characters. Attach longer text as a file.':
    'Açıklama en çok 12.000 karakter olabilir. Daha uzun metni dosya olarak ekleyin.',
  'Describe the task or attach a file.': 'Görevi anlatın ya da bir dosya ekleyin.',
  File: 'Dosya',
  'The link is longer than {REFERENCE_URL_MAX_LENGTH} characters.':
    'Bağlantı {REFERENCE_URL_MAX_LENGTH} karakterden uzun.',
  'Use a link that starts with http:// or https://.':
    'http:// ya da https:// ile başlayan bir bağlantı kullanın.',
  'Remove the user name and password from the link.': 'Bağlantıdan kullanıcı adını ve parolayı kaldırın.',
  'Write the note on one line.': 'Notu tek satırda yazın.',
  'Keep the note to {REFERENCE_URL_NOTE_MAX} characters.':
    'Notu en çok {REFERENCE_URL_NOTE_MAX} karakter tutun.',
  'A file name cannot contain line breaks or control characters.':
    'Dosya adında satır sonu ya da denetim karakteri olamaz.',
  'A file type cannot contain line breaks or control characters.':
    'Dosya türünde satır sonu ya da denetim karakteri olamaz.',
  '{name} is larger than {MATERIAL_MAX_BYTES} MB.': "{name}, {MATERIAL_MAX_BYTES} MB'tan büyük.",
  'must be an https://, ssh:// or git@ URL': 'https://, ssh:// ya da git@ ile başlayan bir adres olmalı',
  'must be a single folder name': 'tek bir klasör adı olmalı',
  'Attach at most {MATERIALS_MAX_FILES} files.': 'En çok {MATERIALS_MAX_FILES} dosya ekleyin.',
  'Add at most {REFERENCE_URLS_MAX} links.': 'En çok {REFERENCE_URLS_MAX} bağlantı ekleyin.',
  'starting the factory needs a vision': 'fabrikayı başlatmak için bir vizyon gerekir',
  'ignored by .gitignore — committing it forces it into the repository':
    '.gitignore tarafından yok sayılıyor — commit etmek onu zorla depoya ekler',
  'nothing to change': 'değiştirilecek bir şey yok',
  'Primary Host CLI / API': 'Birincil CLI / API',
  'Official Anthropic Claude Code CLI with deep worktree tool execution and host OAuth / API key support.':
    'Derin worktree araç kullanımı ve OAuth / API anahtarı desteğiyle resmî Anthropic Claude Code CLI.',
  'Unmodified Claude Code with your own subscription is allowed, also when a platform hosts it.':
    "Değiştirilmemiş Claude Code'u kendi aboneliğinizle kullanmak serbest; bir platform barındırsa bile.",
  'Frontier architectural synthesis, multi-step system planning & deep reasoning.':
    'En üst düzey mimari sentez, çok adımlı sistem planlama ve derin akıl yürütme.',
  'Flagship full-stack engineering, complex backend logic, security & DB design.':
    'Amiral gemisi full-stack mühendislik, karmaşık backend mantığı, güvenlik ve veritabanı tasarımı.',
  'Balanced high-speed coding, test automation, UI components & daily feature work.':
    'Dengeli ve hızlı kodlama, test otomasyonu, UI bileşenleri ve günlük özellik işleri.',
  'Ultra-fast, token-efficient model for quick fixes, linting & lightweight tasks.':
    'Hızlı düzeltmeler, lint ve hafif görevler için çok hızlı, token tasarruflu model.',
  'Agentic UI/UX & Full-Stack': 'Ajan tabanlı UI/UX ve full-stack',
  'Google DeepMind Antigravity CLI specialized in visual UI/UX craftsmanship and full-stack flows.':
    'Görsel UI/UX işçiliği ve full-stack akışlarda uzman Google DeepMind Antigravity CLI.',
  'Consumer logins inside third-party tools are not supported; Google has suspended accounts.':
    'Üçüncü taraf araçlarda tüketici oturumu desteklenmiyor; Google hesapları askıya aldı.',
  'Frontier creative UI/UX design systems, interactive layouts & full-stack architecture.':
    'En üst düzey yaratıcı UI/UX tasarım sistemleri, etkileşimli düzenler ve full-stack mimari.',
  'Large-context multi-file reasoning and complex web/mobile engineering.':
    'Geniş bağlamlı çok dosyalı akıl yürütme ve karmaşık web/mobil mühendislik.',
  'High-speed UI iteration, styling polish & component verification.':
    'Hızlı UI denemeleri, stil düzeltmeleri ve bileşen doğrulama.',
  'Lightweight rapid tasks and quick syntax checks.':
    'Hafif, hızlı görevler ve çabuk söz dizimi kontrolleri.',
  'OpenAI Codex terminal agent, on your ChatGPT plan or an API key.':
    'ChatGPT planınızla ya da bir API anahtarıyla çalışan OpenAI Codex terminal ajanı.',
  'Codex CLI is included in ChatGPT plans.': 'Codex CLI, ChatGPT planlarına dahildir.',
  'Frontier analytical reasoning, complex algorithms & system architecture.':
    'En üst düzey analitik akıl yürütme, karmaşık algoritmalar ve sistem mimarisi.',
  'Flagship general-purpose full-stack engineering and API design.':
    'Genel amaçlı amiral gemisi full-stack mühendislik ve API tasarımı.',
  'Fast reasoning model optimized for code generation and automated testing.':
    'Kod üretimi ve otomatik test için iyileştirilmiş hızlı akıl yürütme modeli.',
  'Compact, low-cost model for quick edits and boilerplate tasks.':
    'Hızlı düzenlemeler ve şablon işler için küçük, düşük maliyetli model.',
  'GitHub Copilot agentic CLI using your GitHub subscription models.':
    'GitHub aboneliğinizin modellerini kullanan ajan tabanlı GitHub Copilot CLI.',
  'No explicit policy for hosted use found; check your plan.':
    'Barındırılan kullanım için açık bir kural bulunamadı; planınızı kontrol edin.',
  'High-capability architectural and backend engineering via Copilot.':
    'Copilot üzerinden yüksek yetenekli mimari ve backend mühendisliği.',
  'Full-stack implementation and UI workflows via Copilot.':
    'Copilot üzerinden full-stack geliştirme ve UI işleri.',
  'Balanced speed and accuracy for daily coding & QA.': 'Günlük kodlama ve QA için dengeli hız ve doğruluk.',
  'Fast lightweight completions and shell assistance.': 'Hızlı, hafif tamamlamalar ve kabuk yardımı.',
  'Aider AI pair-programming CLI with repository map and automatic git commits.':
    "Depo haritası ve otomatik git commit'leri olan Aider yapay zekâ eşli programlama CLI'ı.",
  'Uses your own API keys.': 'Kendi API anahtarlarınızı kullanır.',
  'Deep multi-file refactoring with Architect + Editor mode.':
    'Architect + Editor kipiyle derin, çok dosyalı yeniden düzenleme.',
  'Analytical multi-file code synthesis with OpenAI reasoning.':
    'OpenAI akıl yürütmesiyle analitik, çok dosyalı kod sentezi.',
  'Fast diff-based editing and test fixing.': 'Hızlı, fark tabanlı düzenleme ve test düzeltme.',
  'Lightweight patches and quick edits.': 'Hafif yamalar ve hızlı düzenlemeler.',
  'The open-source agent CLI. Emberline runs it on the models of your own servers.':
    "Açık kaynak ajan CLI'ı. Emberline onu kendi sunucularınızın modelleriyle çalıştırır.",
  'MIT licensed, and it needs no account.': 'MIT lisanslıdır ve hesap istemez.',
  'use letters, digits, ".", "-" or "_"': 'harf, rakam, ".", "-" ya da "_" kullanın',
  'nothing to update': 'güncellenecek bir şey yok',
  'Ready to review': 'İncelemeye hazır',
  Working: 'Çalışıyor',
  'Quality guard blocked': 'Kalite koruması engelledi',
  'Code audit asked for changes': 'Kod denetimi değişiklik istedi',
  'Nothing was checked': 'Hiçbir şey kontrol edilmedi',
  'Pull request not opened': 'Pull request açılamadı',
  'the checks passed, but the pull request could not be opened: {reason}':
    'kontroller geçti ama pull request açılamadı: {reason}',
  'Runs the checks once more, then pushes the branch and opens the pull request.':
    'Kontrolleri bir kez daha çalıştırır, sonra dalı push eder ve pull request açar.',
  'this work brings the checks of the project, and they run once it is merged and you approved them in the project settings':
    'projenin kontrollerini bu iş getiriyor; birleştirilip proje ayarlarında onayladığınızda çalışırlar',
  'the project has no build, lint or test for: {list}':
    'projede şunlar için derleme, lint ya da test yok: {list}',
  'the project has no build, lint or test for this code': 'projede bu kod için derleme, lint ya da test yok',
  'Add checks': 'Kontrol ekle',
  'Ask the agent to name the commands that check this project.':
    'Ajandan bu projeyi kontrol eden komutları yazmasını isteyin.',
  'Build checks could not run': 'Derleme kontrolleri çalıştırılamadı',
  'Build checks failed': 'Derleme kontrolleri başarısız',
  'No completion signal': 'Tamamlanma sinyali yok',
  Blocked: 'Engellendi',
  'Finished without changes': 'Değişiklik yapmadan bitti',
  'Checks cut off by an update': 'Kontroller bir güncellemeyle yarıda kaldı',
  '.emberline/worktree.yml is not valid:': '.emberline/worktree.yml geçerli değil:',
  'this ticket asks for the setup, build, lint and test commands and the preview service':
    'bu görev kurulum, derleme, lint ve test komutlarını ve önizleme servisini istiyor',
  'Worktree config is not valid': 'Worktree yapılandırması geçerli değil',
  'Worktree commands are missing': 'Worktree komutları eksik',
  'Held for review': 'İnceleme için bekletiliyor',
  'must not contain NUL': 'NUL içermemeli',
  'must be a relative path': 'göreli bir yol olmalı',
  'must not contain ".."': '".." içermemeli',
  'must not start with "-"': '"-" ile başlamamalı',
  'a compose service name: letters, digits, ".", "-" and "_" (max 63)':
    'bir compose servis adı: harf, rakam, ".", "-" ve "_" (en çok 63)',
  'letters, digits, "-" and "_" only (max 40)': 'yalnızca harf, rakam, "-" ve "_" (en çok 40)',
  'needs exactly one of "command" and "compose"':
    '"command" ve "compose" alanlarından tam olarak biri gerekli',
  'compose services need version: 2': 'compose servisleri version: 2 ister',
  'duplicate service name': 'yinelenen servis adı',
  'at most one service may set preview: true': 'en çok bir servis preview: true olabilir',
  ".emberline/worktree.yml is ignored by this repository's .gitignore. Emberline committed it anyway, because runs read it from the repository; remove it from .gitignore to keep the two consistent.":
    ".emberline/worktree.yml bu deponun .gitignore dosyası tarafından yok sayılıyor. Çalıştırmalar onu depodan okuduğu için Emberline yine de commit etti; ikisinin tutarlı kalması için onu .gitignore'dan çıkarın.",
  'Edit this file from Project settings so it is committed and approved.':
    "Bu dosyayı Proje ayarları'ndan düzenleyin; böylece commit edilir ve onaylanır.",
  'Senior Technical Product Owner & Requirements Architect':
    'Kıdemli teknik ürün sahibi ve gereksinim mimarı',
  'System Architect': 'Sistem mimarı',
  'Principal Software & Systems Architect': 'Baş yazılım ve sistem mimarı',
  'Staff Design Systems & Frontend UX Engineer': 'Tasarım sistemleri ve frontend UX mühendisi',
  'Software Engineer': 'Yazılım mühendisi',
  'Senior Full-Stack Software Engineer': 'Kıdemli full-stack yazılım mühendisi',
  'Database Architect': 'Veritabanı mimarı',
  'Principal Database & Data Layer Engineer': 'Baş veritabanı ve veri katmanı mühendisi',
  'Staff Quality Assurance & Verification Engineer': 'Kalite güvence ve doğrulama mühendisi',
  'Security Engineer': 'Güvenlik mühendisi',
  'Principal Application Security Engineer': 'Baş uygulama güvenliği mühendisi',
  'rate limit reached': 'hız limitine ulaşıldı',
  'Codex {note} limit reached': 'Codex {note} limitine ulaşıldı',
  usage: 'kullanım',
  weekly: 'haftalık',
  '{n}-hour': '{n} saatlik',
  '{n}-minute': '{n} dakikalık',
  'OpenCode runs on a model server of your own; this run names none.':
    'OpenCode kendi sunucunuzdaki bir modelle çalışır; bu çalıştırma bir model belirtmiyor.',
  'OpenCode reported an error': 'OpenCode bir hata bildirdi',
  'The model server stopped answering': 'Model sunucusu yanıt vermeyi bıraktı',
  'The model server is busy': 'Model sunucusu meşgul',
  "{displayName} can't be kept from changing files on this server, so it can't start in Plan only. Start it in Autonomous mode, or pick another agent.":
    '{displayName} bu sunucuda dosya değiştirmekten alıkonamıyor, bu yüzden Yalnızca plan modunda başlatılamıyor. Otonom modda başlatın ya da başka bir ajan seçin.',
  '{displayName} runs without a terminal to answer in, so in {label} mode it would refuse every command without telling anyone. Start it in Autonomous mode, or pick another agent.':
    '{displayName}, yanıt verilebilecek bir terminal olmadan çalışır; bu yüzden {label} kipinde her komutu kimseye haber vermeden reddederdi. Otonom kipte başlatın ya da başka bir ajan seçin.',
  'ptyd connection is closed': 'ptyd bağlantısı kapalı',
  'ptyd did not answer {method} within {timeoutMs} ms':
    'ptyd, {timeoutMs} ms içinde {method} isteğine yanıt vermedi',
  'ptyd connection closed': 'ptyd bağlantısı kapandı',
  'Context7 Live Library Docs': 'Context7 canlı kütüphane belgeleri',
  'GitHub Repository & PR MCP': "GitHub depo ve PR MCP'si",
  'High-Craft UI & Design Systems Skill': 'Özenli UI ve tasarım sistemleri becerisi',
  'OWASP & Secret-Zero Security Skill': 'OWASP ve sıfır gizli bilgi güvenlik becerisi',
  'Scope: api.': 'Kapsam: api.',
  'Personal access token with Code: read, write & manage, and Build: read to see the state of builds. Enter the address up to the collection, such as https://tfs.example.com/tfs/DefaultCollection.':
    "Code: read, write & manage yetkili bir personal access token; derlemelerin durumunu görmek için Build: read de gerekir. Adresi collection'a kadar yazın, örneğin https://tfs.example.com/tfs/DefaultCollection.",
  'Azure DevOps refused the request ({status}): {detail}':
    'Azure DevOps isteği reddetti ({status}): {detail}',
  'Azure DevOps refused the request ({status})': 'Azure DevOps isteği reddetti ({status})',
  'Azure DevOps answered without a pull request number':
    'Azure DevOps bir pull request numarası olmadan yanıt verdi',
  'Azure DevOps has no release pages': "Azure DevOps'ta sürüm sayfaları yok",
  'Azure DevOps has no release pages: the tag is pushed':
    "Azure DevOps'ta sürüm sayfaları yok: etiket gönderildi",
  'No projects at this address. Add the account again with the collection in its address, such as https://tfs.example.com/tfs/DefaultCollection.':
    'Bu adreste proje yok. Hesabı, adresinde collection da olacak şekilde yeniden ekleyin, örneğin https://tfs.example.com/tfs/DefaultCollection.',
  'Auto — let the agent choose': 'Otomatik: ajan seçsin',
  'Describe what you want; the Bootstrap agent picks the stack from your vision and explains it in PROJECT.md':
    "Ne istediğinizi anlatın; Bootstrap ajanı teknolojiyi vizyonunuzdan seçer ve PROJECT.md'de açıklar",
  'Best for when you are not sure which stack fits: the agent picks one from your vision.':
    'Hangi teknolojinin uyduğundan emin değilseniz en iyisi: ajan vizyonunuza göre seçer.',
  'You review its picks in PROJECT.md, and runs have no setup until you approve its worktree.yml.':
    "Seçimlerini PROJECT.md'de gözden geçirirsiniz; worktree.yml'ini onaylayana kadar çalıştırmaların kurulumu olmaz.",
  'TypeScript monorepo with Vite, Fastify and Drizzle ORM':
    'Vite, Fastify ve Drizzle ORM ile TypeScript monorepo',
  'Best for business apps that need a separate typed API and a rich UI in one TypeScript repo.':
    'Ayrı, tipli bir API ve zengin bir arayüzü tek TypeScript deposunda isteyen iş uygulamaları için en iyisi.',
  'More moving parts than a single framework: two apps, a shared package and a database to run.':
    "Tek bir framework'ten daha çok parça: iki uygulama, ortak bir paket ve çalıştırılacak bir veritabanı.",
  'Next.js full-stack + PostgreSQL': 'Next.js full-stack + PostgreSQL',
  'App Router, server actions and route handlers with Drizzle':
    "Drizzle ile App Router, server action'lar ve route handler'lar",
  'Best for product apps where pages, data loading and the API live in one framework.':
    "Sayfaların, veri yüklemenin ve API'nin tek framework'te olduğu ürün uygulamaları için en iyisi.",
  'Ties you to Next.js conventions; its server features fit Vercel or a Node host best.':
    'Next.js kurallarına bağlar; sunucu özellikleri en çok Vercel ya da bir Node sunucusuna uyar.',
  'TypeScript SPA paired with a Python FastAPI backend': "Python FastAPI backend'iyle eşleşen TypeScript SPA",
  'Best for teams with Python data or ML code behind a TypeScript web UI.':
    'TypeScript web arayüzünün arkasında Python veri ya da ML kodu olan ekipler için en iyisi.',
  'Two languages and toolchains to maintain, and types are not shared across the API boundary.':
    'Bakımı yapılacak iki dil ve araç zinciri var; tipler API sınırından geçmez.',
  'High-throughput Go backend with a React frontend': 'React arayüzüyle yüksek kapasiteli Go backend',
  'Best for APIs with heavy traffic or concurrency, with a React UI on top.':
    "Yoğun trafikli ya da eşzamanlı API'ler ve üzerinde React arayüzü için en iyisi.",
  'Go and TypeScript in one repo, and more boilerplate than a Node backend for simple CRUD.':
    "Tek depoda Go ve TypeScript; basit CRUD için Node backend'den daha çok şablon kod.",
  'Nuxt full-stack platform': 'Nuxt full-stack platform',
  'Nuxt / Vue 3 frontend with a Nitro server': 'Nitro sunucusuyla Nuxt / Vue 3 arayüzü',
  'Best for Vue developers who want pages and server routes in one framework.':
    "Sayfaları ve sunucu yollarını tek framework'te isteyen Vue geliştiricileri için en iyisi.",
  'A smaller ecosystem than React, and SQLite keeps it to a single server instance.':
    "React'ten küçük bir ekosistem; SQLite tek sunucu örneğiyle sınırlar.",
  'React + Vite + Fastify portal': 'React + Vite + Fastify portal',
  'Interactive web portal with a light API and SQLite/Postgres':
    'Hafif bir API ve SQLite/Postgres ile etkileşimli web portalı',
  'Best for internal portals and dashboards backed by a light API.':
    "Hafif bir API'ye dayanan iç portallar ve paneller için en iyisi.",
  'You wire routing and data loading yourself, and pages render in the browser, not on the server.':
    'Yönlendirmeyi ve veri yüklemeyi kendiniz bağlarsınız; sayfalar sunucuda değil tarayıcıda çizilir.',
  'Next.js SaaS starter': 'Next.js SaaS başlangıcı',
  'App Router SaaS dashboard with auth, forms and Postgres':
    'Oturum açma, formlar ve Postgres ile App Router SaaS paneli',
  'Best for SaaS products that need sign-in, dashboards and public pages that rank in search.':
    'Oturum açma, paneller ve aramada öne çıkan herkese açık sayfalar isteyen SaaS ürünleri için en iyisi.',
  'Clerk is a hosted service that costs money past its free tier, and hosting leans on Vercel.':
    "Clerk, ücretsiz katmanından sonra ücretli bir servistir; barındırma Vercel'e yaslanır.",
  'SvelteKit operational web app': 'SvelteKit iş uygulaması',
  'Lean, fast forms and dashboards': 'Yalın, hızlı formlar ve paneller',
  'Best for lean forms and dashboards where small bundles and simple code matter.':
    'Küçük paketlerin ve sade kodun önemli olduğu yalın formlar ve paneller için en iyisi.',
  'A smaller ecosystem with fewer ready-made component libraries than React.':
    "React'ten daha az hazır bileşen kütüphanesi olan küçük bir ekosistem.",
  'Frontend SPA only': 'Yalnızca frontend SPA',
  'Pure client-side app consuming an external API':
    'Harici bir API kullanan, tümüyle istemci taraflı uygulama',
  'Best for a browser-only app that talks to an API someone else runs.':
    'Başkasının çalıştırdığı bir API ile konuşan, yalnızca tarayıcıda çalışan uygulama için en iyisi.',
  'No server of its own: data stays in the browser unless the external API stores it.':
    'Kendi sunucusu yok: harici API saklamadıkça veri tarayıcıda kalır.',
  'Plain HTML/CSS/JS': 'Düz HTML/CSS/JS',
  'Three hand-written files, no build step, served by a tiny static server':
    'Elle yazılmış üç dosya, derleme adımı yok, küçük bir statik sunucuyla sunulur',
  'Best for one or a few pages you edit by hand: no build, edit and refresh.':
    'Elle düzenlediğiniz bir ya da birkaç sayfa için en iyisi: derleme yok, düzenle ve yenile.',
  'No components or templating, so shared parts such as the header are copied by hand.':
    'Bileşen ya da şablon yok; üst bölüm gibi ortak parçalar elle kopyalanır.',
  'Vite (vanilla)': 'Vite (sade)',
  'Vite with vanilla JS and a fast dev server': 'Sade JS ve hızlı geliştirme sunucusuyla Vite',
  'Best for small interactive pages that want ES modules and instant reloads.':
    'ES modülleri ve anında yenileme isteyen küçük etkileşimli sayfalar için en iyisi.',
  'Adds a Node build step and dependencies to what is still a hand-written site.':
    'Hâlâ elle yazılan bir siteye Node derleme adımı ve bağımlılıklar ekler.',
  'Content-focused static site with islands': 'Etkileşimli adacıkları olan, içerik odaklı statik site',
  'Best for content sites with a few interactive islands; it ships static HTML.':
    'Birkaç etkileşimli adacığı olan içerik siteleri için en iyisi; statik HTML üretir.',
  'Needs a Node build step, and interactive parts follow the Astro islands model.':
    "Node derleme adımı ister ve etkileşimli parçalar Astro'nun adacık modelini izler.",
  'Simple template-driven static site generator': 'Şablonlarla çalışan basit statik site üreteci',
  'Best for Markdown blogs and docs with almost no JavaScript.':
    'Neredeyse hiç JavaScript içermeyen Markdown bloglar ve belgeler için en iyisi.',
  'Interactivity is hand-written, and templates (Nunjucks, Liquid) are looser than components.':
    'Etkileşim elle yazılır; şablonlar (Nunjucks, Liquid) bileşenlerden daha gevşektir.',
  'TypeScript Fastify + PostgreSQL service': 'TypeScript Fastify + PostgreSQL servisi',
  'Typed REST service with Drizzle and Redis': 'Drizzle ve Redis ile tipli REST servisi',
  'Best for typed REST services that share TypeScript with a web frontend.':
    "TypeScript'i bir web arayüzüyle paylaşan tipli REST servisleri için en iyisi.",
  'Node runs one thread per process, so CPU-heavy work needs workers or another service.':
    'Node süreç başına tek iş parçacığı çalıştırır; yoğun CPU işi worker ya da başka bir servis ister.',
  'Async Python service with Pydantic': 'Pydantic ile asenkron Python servisi',
  'Best for services close to Python data, ML or scripting code, with automatic API docs.':
    'Python veri, ML ya da betik koduna yakın, API belgeleri otomatik servisler için en iyisi.',
  'Lower raw throughput than Go or Rust, and async SQLAlchemy takes some learning.':
    "Go ya da Rust'tan düşük ham kapasite; asenkron SQLAlchemy biraz öğrenme ister.",
  'Go high-throughput API / gRPC': 'Yüksek kapasiteli Go API / gRPC',
  'Go net/http or Chi with gRPC and sqlc': 'gRPC ve sqlc ile Go net/http ya da Chi',
  'Best for high-throughput APIs and gRPC services shipped as one small binary.':
    "Tek küçük dosya olarak dağıtılan yüksek kapasiteli API'ler ve gRPC servisleri için en iyisi.",
  'More boilerplate for simple CRUD, and sqlc means writing the SQL by hand.':
    "Basit CRUD için daha çok şablon kod; sqlc, SQL'i elle yazmak demektir.",
  'Rust Axum + SQLx service': 'Rust Axum + SQLx servisi',
  'Tokio-based service with compile-time checked SQL':
    "SQL'i derleme sırasında kontrol edilen, Tokio tabanlı servis",
  'Best for services where latency, memory use and correctness matter most.':
    'Gecikmenin, bellek kullanımının ve doğruluğun en önemli olduğu servisler için en iyisi.',
  'Slow compiles and a steep learning curve; SQLx checks need a database or cached query data to build.':
    'Yavaş derleme ve dik öğrenme eğrisi; SQLx kontrolleri derlemek için veritabanı ya da önbelleğe alınmış sorgu verisi ister.',
  'TypeScript + Python multi-agent platform': 'TypeScript + Python çok ajanlı platform',
  'React streaming console over an agent router with pgvector':
    "pgvector'lü bir ajan yönlendiricisi üzerinde React canlı konsolu",
  'Best for multi-agent products with a live web console and vector search in Postgres.':
    "Canlı web konsolu ve Postgres'te vektör araması olan çok ajanlı ürünler için en iyisi.",
  'Two languages, a database and a router to operate: the most setup of the agent presets.':
    'İşletilecek iki dil, bir veritabanı ve bir yönlendirici: ajan hazır ayarları içinde en çok kurulum isteyeni.',
  'Python autonomous agent and RAG pipeline': 'Python otonom ajan ve RAG hattı',
  'FastAPI service with provider SDKs and a vector store':
    "Sağlayıcı SDK'ları ve vektör deposuyla FastAPI servisi",
  'Best for retrieval (RAG) pipelines and autonomous agents built on Python AI libraries.':
    'Python yapay zekâ kütüphaneleriyle kurulan RAG hatları ve otonom ajanlar için en iyisi.',
  'No web UI, only a terminal stream, and Qdrant is one more service to run.':
    'Web arayüzü yok, yalnızca terminal akışı var; Qdrant çalıştırılacak bir servis daha demek.',
  'MCP server and tool suite': 'MCP sunucusu ve araç takımı',
  'Model Context Protocol server with a local knowledge index':
    'Yerel bilgi indeksiyle Model Context Protocol sunucusu',
  'Best for giving AI assistants tools and data over the Model Context Protocol.':
    'Yapay zekâ asistanlarına Model Context Protocol üzerinden araç ve veri vermek için en iyisi.',
  'It serves other agents, not end users, so it is only useful from clients that speak MCP.':
    'Son kullanıcılara değil diğer ajanlara hizmet eder; yalnızca MCP konuşan istemcilerden işe yarar.',
  'Windows desktop app (C# / .NET)': 'Windows masaüstü uygulaması (C# / .NET)',
  'Native Windows program as one .exe that needs nothing installed':
    'Başka bir şey kurmak gerekmeden çalışan tek .exe olarak yerel Windows programı',
  'Best for programs for Windows, also ones that reach deep into the system.':
    'Sistemin derinine inenler dahil, Windows programları için en iyisi.',
  'Runs only on Windows. Emberline builds the .exe but cannot start it, so you try it on your computer.':
    "Yalnızca Windows'ta çalışır. Emberline .exe'yi derler ama başlatamaz; bilgisayarınızda siz denersiniz.",
  'WPF (Windows)': 'WPF (Windows)',
  'Windows desktop interfaces in C#; runs only on Windows.':
    "C# ile Windows masaüstü arayüzleri; yalnızca Windows'ta çalışır.",
  'Tauri desktop app (Rust + React)': 'Tauri masaüstü uygulaması (Rust + React)',
  'Small native shell around a React UI': 'React arayüzünün etrafında küçük yerel bir kabuk',
  'Best for small, fast desktop apps with a web UI and Rust for native work.':
    'Web arayüzlü, yerel işler için Rust kullanan küçük ve hızlı masaüstü uygulamaları için en iyisi.',
  'Native code is Rust. Emberline builds it for Linux only; the Windows and macOS versions need such a computer.':
    "Yerel kod Rust'tır. Emberline yalnızca Linux için derler; Windows ve macOS sürümleri öyle bir bilgisayar ister.",
  'Capacitor Android / hybrid app': 'Capacitor Android / hibrit uygulama',
  'React web UI wrapped for Android': 'Android için sarılmış React web arayüzü',
  'Best for turning a React web app into an Android app with access to device APIs.':
    "Bir React web uygulamasını cihaz API'lerine erişen bir Android uygulamasına dönüştürmek için en iyisi.",
  'Feels less native than a native UI, and heavy animation can stutter in the webview.':
    "Yerel arayüzden daha az yerel hissettirir; ağır animasyonlar webview'de takılabilir.",
  'React Native / Expo app': 'React Native / Expo uygulaması',
  'Cross-platform mobile app with Expo Router': 'Expo Router ile çok platformlu mobil uygulama',
  'Best for iOS and Android apps from one React Native codebase with fast iteration.':
    'Tek React Native kod tabanından hızlı geliştirilen iOS ve Android uygulamaları için en iyisi.',
  'Native modules outside Expo need a custom dev build, and app store review applies.':
    'Expo dışındaki yerel modüller özel geliştirme derlemesi ister ve mağaza incelemesi gerekir.',
  'Flutter cross-platform app': 'Flutter çok platformlu uygulama',
  'Material/Cupertino UI for mobile and desktop': 'Mobil ve masaüstü için Material/Cupertino arayüzü',
  'Best for one polished UI that looks the same on phones and desktops.':
    'Telefonda ve masaüstünde aynı görünen tek, özenli bir arayüz için en iyisi.',
  'Dart is a separate language. Emberline builds it for Android, Linux and the web, not for Windows or macOS.':
    'Dart ayrı bir dildir. Emberline Android, Linux ve web için derler; Windows veya macOS için derlemez.',
  'Electron desktop studio': 'Electron masaüstü stüdyosu',
  'TypeScript Electron app with a React renderer': 'React arayüzlü TypeScript Electron uygulaması',
  'Best for feature-rich desktop tools that need Node APIs and the same UI on every OS.':
    "Node API'lerine ve her işletim sisteminde aynı arayüze ihtiyaç duyan zengin masaüstü araçları için en iyisi.",
  'Large downloads and high memory use, since every app ships its own Chromium.':
    "Her uygulama kendi Chromium'uyla geldiği için büyük indirmeler ve yüksek bellek kullanımı.",
  'Python CLI and system automation': 'Python CLI ve sistem otomasyonu',
  'Typer subcommands with Rich output and rollback manifests':
    'Rich çıktısı ve geri alma kayıtlarıyla Typer alt komutları',
  'Best for system automation and admin scripts with friendly terminal output.':
    'Okunaklı terminal çıktısı olan sistem otomasyonu ve yönetim betikleri için en iyisi.',
  'Users need a Python runtime, and it starts slower than a compiled binary.':
    'Kullanıcılar Python çalışma ortamına ihtiyaç duyar ve derlenmiş bir programdan yavaş açılır.',
  'Go single-binary CLI / TUI': 'Tek dosyalık Go CLI / TUI',
  'Cobra with BubbleTea interactive screens': 'BubbleTea etkileşimli ekranlarıyla Cobra',
  'Best for CLIs and TUIs shipped as one static binary for every OS.':
    "Her işletim sistemi için tek statik dosya olarak dağıtılan CLI'lar ve TUI'ler için en iyisi.",
  "BubbleTea's model-update-view style takes getting used to for simple tools.":
    "BubbleTea'nin model-update-view tarzına basit araçlarda alışmak zaman alır.",
  'Rust CLI / TUI utility': 'Rust CLI / TUI aracı',
  'Clap derive with Ratatui': 'Ratatui ile Clap derive',
  'Best for fast, reliable CLI and TUI utilities with strict argument parsing.':
    'Argümanları katı biçimde çözümleyen hızlı, güvenilir CLI ve TUI araçları için en iyisi.',
  'Slow compiles and a steeper learning curve than Go or Python.':
    "Yavaş derleme ve Go ya da Python'dan dik bir öğrenme eğrisi.",
  'Commander or Clack prompts for DevOps automation':
    'DevOps otomasyonu için Commander ya da Clack istemleri',
  'Best for DevOps and JavaScript-ecosystem tools that npm users install in one command.':
    'npm kullanıcılarının tek komutla kurduğu DevOps ve JavaScript araçları için en iyisi.',
  'Needs Node on the target machine, and it starts slower than a binary.':
    'Hedef makinede Node ister ve derlenmiş bir programdan yavaş açılır.',
  'Hardware tooling with a serial console': 'Seri konsollu donanım araçları',
  'Best for ESP32 and Arduino boards with a quick build, flash and monitor loop.':
    'Hızlı derle, yükle ve izle döngüsüyle ESP32 ve Arduino kartları için en iyisi.',
  'The Arduino layer hides details, so advanced Wi-Fi, power or RTOS tuning gets harder.':
    'Arduino katmanı ayrıntıları gizler; ileri Wi-Fi, güç ya da RTOS ayarları zorlaşır.',
  'ESP-IDF IoT firmware': "ESP-IDF IoT firmware'i",
  'Wi-Fi/BLE/MQTT firmware with a captive portal': "Kurulum portallı Wi-Fi/BLE/MQTT firmware'i",
  'Best for connected ESP32 devices that need Wi-Fi, BLE, MQTT and a setup portal.':
    'Wi-Fi, BLE, MQTT ve kurulum portalı isteyen bağlı ESP32 cihazları için en iyisi.',
  'ESP32 only, with a larger and lower-level SDK than Arduino.':
    "Yalnızca ESP32; Arduino'dan daha büyük ve düşük seviyeli bir SDK.",
  'STM32 / RP2040 firmware': "STM32 / RP2040 firmware'i",
  'Embedded C/C++ or Rust on a Cortex-M part': 'Cortex-M üzerinde gömülü C/C++ ya da Rust',
  'Best for low-level firmware on Cortex-M chips with tight timing or power budgets.':
    'Zamanlama ya da güç bütçesi dar Cortex-M çiplerinde düşük seviyeli firmware için en iyisi.',
  'More manual work: clock and pin setup, linker scripts and flashing tools.':
    'Daha çok el işi: saat ve pin ayarı, linker betikleri ve yükleme araçları.',
  'TypeScript universal SDK': 'Evrensel TypeScript SDK',
  'ESM + CJS + type declarations with VitePress docs': 'VitePress belgeleriyle ESM + CJS + tip bildirimleri',
  'Best for SDKs used from Node and browsers, with typed APIs and a docs site.':
    "Node'dan ve tarayıcılardan kullanılan, tipli API'li ve belge siteli SDK'lar için en iyisi.",
  'Shipping both ESM and CommonJS adds build and packaging config to maintain.':
    'Hem ESM hem CommonJS dağıtmak, bakımı gereken derleme ve paketleme ayarları ekler.',
  'Python SDK / PyPI package': 'Python SDK / PyPI paketi',
  'Typed Python core with MkDocs': 'MkDocs ile tipli Python çekirdeği',
  'Best for Python packages on PyPI with typed APIs and a MkDocs site.':
    "Tipli API'si ve MkDocs sitesi olan PyPI paketleri için en iyisi.",
  'Packaging and the range of supported Python versions need ongoing upkeep.':
    'Paketleme ve desteklenen Python sürümleri sürekli bakım ister.',
  'Rust crate': "Rust crate'i",
  'Library crate with rustdoc and examples': "rustdoc ve örneklerle kütüphane crate'i",
  'Best for Rust crates on crates.io with API docs and runnable examples.':
    "API belgeleri ve çalıştırılabilir örnekleri olan crates.io crate'leri için en iyisi.",
  'Only Rust code can use it directly; other languages need bindings.':
    'Doğrudan yalnızca Rust kodu kullanabilir; diğer diller bağlayıcı ister.',
  'Canvas game on Vite with a fixed-timestep loop': 'Sabit zaman adımlı döngüyle Vite üzerinde canvas oyunu',
  'Best for 2D browser games with a hand-written loop and no engine overhead.':
    'Elle yazılmış döngülü, motor yükü olmayan 2D tarayıcı oyunları için en iyisi.',
  'No engine: sprites, collisions, audio and scenes are all yours to build.':
    "Motor yok: sprite'ları, çarpışmaları, sesi ve sahneleri siz kurarsınız.",
  '3D WebGL scene (Three.js)': '3D WebGL sahnesi (Three.js)',
  'Three.js scene with Rapier physics': 'Rapier fiziğiyle Three.js sahnesi',
  'Best for 3D scenes, visualisations and physics toys in the browser.':
    'Tarayıcıda 3D sahneler, görselleştirmeler ve fizik oyuncakları için en iyisi.',
  '3D assets and performance tuning take time, and phone GPUs limit scene size.':
    "3D içerik ve başarım ayarı zaman alır; telefon GPU'ları sahne boyutunu sınırlar.",
  'Polyglot monorepo': 'Çok dilli monorepo',
  'TypeScript, Python and Go or Rust in one repo; you decide the rest':
    'Tek depoda TypeScript, Python ve Go ya da Rust; gerisine siz karar verirsiniz',
  'Best for repos that combine TypeScript, Python and Go or Rust parts.':
    'TypeScript, Python ve Go ya da Rust parçalarını birleştiren depolar için en iyisi.',
  'Several toolchains to set up and keep working from the repo root.':
    'Depo kökünden kurulup çalışır tutulacak birkaç araç zinciri.',
  'Blank project': 'Boş proje',
  'Only the project docs; the agent proposes a stack in the Bootstrap ticket':
    'Yalnızca proje belgeleri; ajan Bootstrap görevinde bir teknoloji önerir',
  'Best for starting from the project docs alone and reviewing the stack the agent proposes.':
    'Yalnızca proje belgeleriyle başlayıp ajanın önerdiği teknolojiyi gözden geçirmek için en iyisi.',
  'Nothing is set up until the Bootstrap ticket runs and you approve its worktree.yml.':
    "Bootstrap görevi çalışıp siz worktree.yml'ini onaylayana kadar hiçbir şey kurulmaz.",
  'Full-Stack Platform': 'Full-stack platform',
  'Frontend, backend API and database in one repo (portals, ERP/CRM, workflow systems)':
    'Tek depoda frontend, backend API ve veritabanı (portallar, ERP/CRM, iş akışı sistemleri)',
  'Web App / SaaS': 'Web uygulaması / SaaS',
  'Dashboards, multi-step forms, incident tracking and client web apps':
    'Paneller, çok adımlı formlar, olay takibi ve müşteri web uygulamaları',
  'Static Website': 'Statik web sitesi',
  'Landing pages, portfolios, docs and blogs served as plain files':
    'Düz dosya olarak sunulan tanıtım sayfaları, portfolyolar, belgeler ve bloglar',
  'Backend API / Microservice': 'Backend API / mikroservis',
  'REST, GraphQL or gRPC service, background workers or a data pipeline':
    'REST, GraphQL ya da gRPC servisi, arka plan işçileri ya da veri hattı',
  'AI Agents / Orchestrator': 'Yapay zekâ ajanları / orkestratör',
  'Multi-agent systems, RAG pipelines, MCP servers and tool suites':
    'Çok ajanlı sistemler, RAG hatları, MCP sunucuları ve araç takımları',
  'Desktop / Mobile App': 'Masaüstü / mobil uygulama',
  'Native, hybrid or cross-platform apps for phones and desktops':
    'Telefonlar ve masaüstü için yerel, hibrit ya da çok platformlu uygulamalar',
  'CLI / Automation Tool': 'CLI / otomasyon aracı',
  'Command-line tools, TUIs, system and infrastructure automation':
    "Komut satırı araçları, TUI'ler, sistem ve altyapı otomasyonu",
  'Embedded / IoT Firmware': "Gömülü / IoT firmware'i",
  'Microcontroller firmware, hardware tools and connected devices':
    "Mikrodenetleyici firmware'i, donanım araçları ve bağlı cihazlar",
  'SDK / Package Library': 'SDK / paket kütüphanesi',
  'Reusable libraries and SDKs published to a package registry':
    "Bir paket kayıt deposunda yayımlanan yeniden kullanılabilir kütüphaneler ve SDK'lar",
  'Game / Interactive Canvas': 'Oyun / etkileşimli canvas',
  '2D/3D WebGL, canvas, physics simulations and browser games':
    '2D/3D WebGL, canvas, fizik simülasyonları ve tarayıcı oyunları',
  'Custom Project': 'Özel proje',
  'Tailored or polyglot architecture with your own workflow':
    'Kendi iş akışınızla size özel ya da çok dilli mimari',
  'Interactive single-page apps and dashboards; the largest ecosystem, rendered in the browser.':
    'Etkileşimli tek sayfalık uygulamalar ve paneller; tarayıcıda çizilen en büyük ekosistem.',
  'React with routing, server rendering and API routes built in; good when pages need SEO.':
    'Yönlendirme, sunucuda çizim ve API yolları yerleşik React; sayfalar SEO istediğinde iyidir.',
  'Vue single-page apps; approachable templates and a gentle learning curve.':
    'Vue tek sayfalık uygulamaları; kolay şablonlar ve yumuşak bir öğrenme eğrisi.',
  'Vue with file routing, server rendering and server routes built in.':
    'Dosya tabanlı yönlendirme, sunucuda çizim ve sunucu yolları yerleşik Vue.',
  'Small, fast apps with little boilerplate; the compiler removes most framework code.':
    'Az şablon kodlu küçük, hızlı uygulamalar; derleyici framework kodunun çoğunu kaldırır.',
  'Fine-grained reactive UIs with very small bundles; a smaller ecosystem than React.':
    "Çok küçük paketlerle ince ayarlı reaktif arayüzler; React'ten küçük bir ekosistem.",
  'Large teams that want one opinionated framework with forms, routing and DI built in.':
    "Formları, yönlendirmesi ve DI'ı yerleşik, kuralları belli tek framework isteyen büyük ekipler.",
  'HTMX + server templates': 'HTMX + sunucu şablonları',
  'Server-rendered pages with a little interactivity and almost no client JavaScript.':
    "Az etkileşimli, neredeyse hiç istemci JavaScript'i olmayan, sunucuda çizilen sayfalar.",
  'Content sites with a few interactive islands; ships static HTML by default.':
    'Birkaç etkileşimli adacığı olan içerik siteleri; varsayılan olarak statik HTML üretir.',
  'No build step: edit a file and refresh. No components or templating.':
    'Derleme adımı yok: dosyayı düzenleyip yenileyin. Bileşen ya da şablon yok.',
  'Plain JavaScript with ES modules and hot reload; no framework.':
    'ES modülleri ve anında yenilemeyle düz JavaScript; framework yok.',
  'Markdown blogs and docs built from templates into plain HTML with almost no JS.':
    "Şablonlardan neredeyse hiç JS'siz düz HTML'e derlenen Markdown bloglar ve belgeler.",
  'OpenAPI docs UI (headless API)': 'OpenAPI belge arayüzü (arayüzsüz API)',
  'Headless APIs: an OpenAPI page documents the endpoints and lets people try them.':
    "Arayüzsüz API'ler: bir OpenAPI sayfası uç noktaları belgeler ve denenmesini sağlar.",
  'MCP Inspector / CLI status': 'MCP Inspector / CLI durumu',
  "Checking an MCP server's tools and resources with the official inspector or a CLI.":
    'Bir MCP sunucusunun araçlarını ve kaynaklarını resmî inceleyiciyle ya da bir CLI ile kontrol etmek.',
  'CLI / TUI stream': 'CLI / TUI akışı',
  'Agents watched from a terminal: streamed output, no web UI to build.':
    'Terminalden izlenen ajanlar: akan çıktı, kurulacak web arayüzü yok.',
  "iOS and Android apps in React, with Expo's build tooling and over-the-air updates.":
    "React ile iOS ve Android uygulamaları; Expo'nun derleme araçları ve uzaktan güncellemeleriyle.",
  'Flutter widgets': "Flutter widget'ları",
  'One Dart UI codebase for mobile, desktop and web, drawn by Flutter itself.':
    "Mobil, masaüstü ve web için Flutter'ın kendisinin çizdiği tek Dart arayüz kod tabanı.",
  'Node CLIs: Commander parses subcommands, Clack draws friendly prompts.':
    "Node CLI'ları: Commander alt komutları çözümler, Clack okunaklı istemler çizer.",
  'Go CLIs with subcommands (Cobra) and interactive terminal screens (BubbleTea).':
    "Alt komutlu (Cobra) ve etkileşimli terminal ekranlı (BubbleTea) Go CLI'ları.",
  'Rust CLIs with derived argument parsing (Clap) and full-screen TUIs (Ratatui).':
    "Türetilmiş argüman çözümleme (Clap) ve tam ekran TUI'lerle (Ratatui) Rust CLI'ları.",
  'Python CLIs built from type hints (Typer) with tables, colours and progress bars (Rich).':
    "Tip ipuçlarından (Typer) kurulan; tablolu, renkli ve ilerleme çubuklu (Rich) Python CLI'ları.",
  'Bash subcommands': 'Bash alt komutları',
  'Small automation with no runtime to install; gets hard to test as it grows.':
    'Kurulacak çalışma ortamı olmayan küçük otomasyon; büyüdükçe test etmesi zorlaşır.',
  'Serial console / Web-Serial': 'Seri konsol / Web-Serial',
  'Debugging and controlling a device over USB serial, also from Chrome via Web Serial.':
    "Bir cihazı USB seri üzerinden, Web Serial ile Chrome'dan da izlemek ve denetlemek.",
  'Captive portal / web dashboard': 'Kurulum portalı / web paneli',
  'Wi-Fi setup and status pages served by the device itself.':
    'Cihazın kendisinin sunduğu Wi-Fi kurulum ve durum sayfaları.',
  'OLED / display status': 'OLED / ekran durumu',
  'Showing status on a small attached display, with no network needed.':
    'Ağ gerekmeden, bağlı küçük bir ekranda durum göstermek.',
  'VitePress docs': 'VitePress belgeleri',
  'Library docs written in Markdown, built into a fast Vite-powered site.':
    'Markdown ile yazılıp Vite destekli hızlı bir siteye derlenen kütüphane belgeleri.',
  'MkDocs site': 'MkDocs sitesi',
  'Markdown docs for Python projects; pairs with mkdocstrings for API reference.':
    'Python projeleri için Markdown belgeleri; API başvurusu için mkdocstrings ile eşleşir.',
  'Storybook playground': 'Storybook deneme alanı',
  'UI component libraries: browse and test each component on its own.':
    'UI bileşen kütüphaneleri: her bileşene tek başına göz atıp test edin.',
  'rustdoc + example binaries': 'rustdoc + örnek programlar',
  'Rust API docs generated from doc comments, plus runnable examples.':
    'Belge yorumlarından üretilen Rust API belgeleri ve çalıştırılabilir örnekler.',
  '2D games drawn directly on a canvas, with full control and no engine.':
    "Tam denetimle ve motorsuz, doğrudan canvas'a çizilen 2D oyunlar.",
  'Complete 2D games: the engine handles scenes, sprites, physics and input.':
    "Eksiksiz 2D oyunlar: motor sahneleri, sprite'ları, fiziği ve girdiyi üstlenir.",
  'Fast WebGL 2D rendering for games and visuals; you write the game logic.':
    'Oyunlar ve görseller için hızlı WebGL 2D çizim; oyun mantığını siz yazarsınız.',
  '3D scenes in WebGL; React Three Fiber if the UI is already React.':
    "WebGL'de 3D sahneler; arayüz zaten React ise React Three Fiber.",
  '3D games with a full engine: physics, GUI and a scene inspector included.':
    'Tam motorlu 3D oyunlar: fizik, GUI ve sahne inceleyicisi dahil.',
  'Quick, playful 2D games and game jams with a very small API.':
    'Çok küçük bir API ile hızlı, eğlenceli 2D oyunlar ve oyun maratonları.',
  'Fast Node HTTP APIs with schema-validated routes (Zod) and a plugin system.':
    "Şemayla doğrulanan yolları (Zod) ve eklenti sistemi olan hızlı Node HTTP API'leri.",
  'Small TypeScript APIs that run on Node, Bun, Deno or edge runtimes.':
    "Node, Bun, Deno ya da edge ortamlarında çalışan küçük TypeScript API'leri.",
  'Large Node backends that want modules, dependency injection and decorators.':
    "Modüller, bağımlılık enjeksiyonu ve dekoratörler isteyen büyük Node backend'leri.",
  'Simple Node APIs with the most middleware and tutorials available; minimal structure.':
    "En çok middleware'i ve öğretici kaynağı olan basit Node API'leri; az yapı.",
  'TypeScript frontends that call the backend with end-to-end types and no API schema.':
    "Backend'i uçtan uca tiplerle ve API şeması olmadan çağıran TypeScript arayüzleri.",
  'Next.js route handlers / server actions': "Next.js route handler'ları / server action'ları",
  'Server code inside the Next.js app; no separate backend to run.':
    'Next.js uygulamasının içindeki sunucu kodu; çalıştırılacak ayrı backend yok.',
  'SvelteKit server routes': 'SvelteKit sunucu yolları',
  'Server logic and form actions inside the SvelteKit app.':
    'SvelteKit uygulamasının içindeki sunucu mantığı ve form işlemleri.',
  'Nuxt / Nitro server': 'Nuxt / Nitro sunucusu',
  'Server routes inside the Nuxt app; deploys to many hosts.':
    'Nuxt uygulamasının içindeki sunucu yolları; pek çok barındırıcıya dağıtılır.',
  'Supabase edge functions': 'Supabase edge fonksiyonları',
  'Small serverless functions next to a Supabase database, on the Deno runtime.':
    'Supabase veritabanının yanında, Deno üzerinde küçük sunucusuz fonksiyonlar.',
  'Python APIs with type-checked requests and automatic OpenAPI docs.':
    "İstekleri tip kontrollü ve OpenAPI belgeleri otomatik Python API'leri.",
  'Python apps that want an ORM, admin panel and auth included.':
    'ORM, yönetim paneli ve kimlik doğrulaması dahil gelen Python uygulamaları.',
  'Fast, low-memory HTTP and gRPC services compiled to a single binary.':
    'Tek dosyaya derlenen hızlı, az bellekli HTTP ve gRPC servisleri.',
  'Services where latency and memory matter; a strict compiler and slower builds.':
    'Gecikmenin ve belleğin önemli olduğu servisler; katı derleyici ve yavaş derlemeler.',
  'C# teams: fast, mature web APIs with strong tooling.':
    "C# ekipleri: güçlü araçlarla hızlı, olgun web API'leri.",
  'Java or Kotlin teams and enterprise integrations; a heavier runtime.':
    'Java ya da Kotlin ekipleri ve kurumsal entegrasyonlar; daha ağır bir çalışma ortamı.',
  'Agent router + provider SDKs': "Ajan yönlendirici + sağlayıcı SDK'ları",
  'Routing tasks between agents and model providers behind one service.':
    'Görevleri tek servis arkasında ajanlar ve model sağlayıcıları arasında yönlendirmek.',
  'Exposing tools and resources to AI clients over the Model Context Protocol.':
    'Yapay zekâ istemcilerine Model Context Protocol üzerinden araç ve kaynak sunmak.',
  'Tauri core (Rust IPC)': 'Tauri çekirdeği (Rust IPC)',
  'Native work (files, OS APIs) in Rust, called from the UI over IPC.':
    "Rust'ta yapılan ve arayüzden IPC ile çağrılan yerel işler (dosyalar, işletim sistemi API'leri).",
  'Node and OS access in the main process, exposed to the UI through a preload script.':
    'Ana süreçte Node ve işletim sistemi erişimi; arayüze preload betiğiyle sunulur.',
  'Capacitor native bridge': 'Capacitor yerel köprüsü',
  'Calling device APIs such as camera and storage from a web UI on mobile.':
    "Mobilde web arayüzünden kamera ve depolama gibi cihaz API'lerini çağırmak.",
  'Expo native modules / REST sync': 'Expo yerel modülleri / REST eşitleme',
  'Device features through Expo modules, with data synced to a REST API.':
    "Expo modülleriyle cihaz özellikleri; veriler bir REST API'ye eşitlenir.",
  'OS / system integration': 'İşletim sistemi entegrasyonu',
  'Running system commands and working with files: the core of most CLIs.':
    "Sistem komutları çalıştırmak ve dosyalarla çalışmak: çoğu CLI'ın özü.",
  'ESP32 and Arduino boards using Arduino libraries for I2C, SPI and sensors.':
    'I2C, SPI ve sensörler için Arduino kütüphanelerini kullanan ESP32 ve Arduino kartları.',
  "Espressif's own SDK with FreeRTOS, for Wi-Fi, BLE and MQTT on the ESP32.":
    "ESP32'de Wi-Fi, BLE ve MQTT için Espressif'in FreeRTOS'lu kendi SDK'sı.",
  'The STM32 HAL or the RP2040 Pico SDK, for low-level control of the chip.':
    'Çipin düşük seviyeli denetimi için STM32 HAL ya da RP2040 Pico SDK.',
  'Typed SDK core': 'Tipli SDK çekirdeği',
  'A small, typed public API that the rest of the library builds on.':
    'Kütüphanenin geri kalanının dayandığı küçük, tipli bir genel API.',
  'Plugin / adapter SDK': "Eklenti / adaptör SDK'sı",
  'Libraries that others extend with their own plugins or adapters.':
    'Başkalarının kendi eklentileri ya da adaptörleriyle genişlettiği kütüphaneler.',
  'Deterministic tick engine + Web Audio': 'Belirlenimci tick motoru + Web Audio',
  'Fixed-timestep game logic that replays the same way every time, with Web Audio sound.':
    'Her seferinde aynı biçimde oynayan sabit zaman adımlı oyun mantığı ve Web Audio sesi.',
  'WebSockets multiplayer server': 'WebSockets çok oyunculu sunucu',
  'Real-time multiplayer: a server owns the game state and syncs the players.':
    'Gerçek zamanlı çok oyunculu: oyun durumu sunucudadır ve oyuncuları o eşitler.',
  'Physics in Web Workers (Rapier)': "Web Worker'larda fizik (Rapier)",
  'Heavy physics off the main thread, so rendering stays smooth.':
    'Ağır fizik ana iş parçacığının dışında; çizim akıcı kalır.',
  Database: 'Veritabanı',
  'One database file and no server to run; fits a single app instance. Typed queries.':
    'Tek veritabanı dosyası, çalıştırılacak sunucu yok; tek uygulama örneğine uyar. Tipli sorgular.',
  'A server database for many users and app instances, with typed SQL-like queries.':
    'Çok kullanıcı ve uygulama örneği için sunucu veritabanı; SQL benzeri tipli sorgular.',
  'Postgres through a schema file, a generated client and managed migrations.':
    'Şema dosyası, üretilen istemci ve yönetilen geçişlerle Postgres.',
  'Postgres from Python with the most mature ORM and Alembic migrations.':
    "En olgun ORM ve Alembic geçişleriyle Python'dan Postgres.",
  'Go code generated from hand-written SQL; fast and explicit.':
    "Elle yazılmış SQL'den üretilen Go kodu; hızlı ve açık.",
  'Rust with SQL checked against the database at compile time.':
    "SQL'i derleme sırasında veritabanına karşı kontrol edilen Rust.",
  'Hosted Postgres with auth, storage and a dashboard; less to run yourself.':
    'Kimlik doğrulama, depolama ve panel içeren barındırılan Postgres; sizin işleteceğiniz daha az şey.',
  'Hosted document data with live sync to clients; limited queries and joins.':
    'İstemcilere canlı eşitlenen barındırılan belge verisi; sınırlı sorgu ve join.',
  'Teams or hosts that already run MySQL or MariaDB.':
    'Zaten MySQL ya da MariaDB kullanan ekipler ya da sunucular.',
  'Flexible documents whose shape changes often; joins are weaker than in SQL.':
    "Yapısı sık değişen esnek belgeler; join'ler SQL'dekinden zayıftır.",
  'Caches, queues, rate limits and sessions; not meant as the only data store.':
    'Önbellekler, kuyruklar, hız sınırları ve oturumlar; tek veri deposu olarak düşünülmemiştir.',
  'Embeddings next to regular data in Postgres: one database for RAG.':
    "Postgres'te normal verilerin yanında embedding'ler: RAG için tek veritabanı.",
  'Qdrant vector store': 'Qdrant vektör deposu',
  'A dedicated vector database for large or fast similarity search.':
    'Büyük ya da hızlı benzerlik araması için özel vektör veritabanı.',
  'SQLite / local knowledge index': 'SQLite / yerel bilgi indeksi',
  'A local SQLite index the server reads; no database service to run.':
    'Sunucunun okuduğu yerel bir SQLite indeksi; çalıştırılacak veritabanı servisi yok.',
  "Data kept in the user's browser only: nothing to host, nothing shared between devices.":
    'Yalnızca kullanıcının tarayıcısında tutulan veri: barındırılacak ya da cihazlar arasında paylaşılan bir şey yok.',
  'Local SQLite / JSON store': 'Yerel SQLite / JSON deposu',
  "Data on the user's own device, in SQLite or JSON files.":
    'Kullanıcının kendi cihazında, SQLite ya da JSON dosyalarındaki veri.',
  'On-device storage in Expo apps: SQLite for records, MMKV for fast key-value data.':
    'Expo uygulamalarında cihazda depolama: kayıtlar için SQLite, hızlı anahtar-değer için MMKV.',
  'Typed, reactive SQLite queries in Flutter apps.':
    'Flutter uygulamalarında tipli, reaktif SQLite sorguları.',
  'TOML / YAML / JSON config files': 'TOML / YAML / JSON ayar dosyaları',
  'Settings kept in human-editable TOML, YAML or JSON files.':
    'İnsanların düzenleyebildiği TOML, YAML ya da JSON dosyalarındaki ayarlar.',
  'NVS / EEPROM flash storage': 'NVS / EEPROM flash depolama',
  'Small key-value settings kept on the chip across reboots.':
    'Yeniden başlatmalarda çipte kalan küçük anahtar-değer ayarları.',
  "Files such as configs, web assets or logs on the chip's flash.":
    'Çipin flash belleğindeki ayar, web içeriği ya da günlük dosyaları.',
  'External SPI NOR flash': 'Harici SPI NOR flash',
  'Bulk logs or assets on an external SPI flash chip.':
    'Harici bir SPI flash çipinde büyük günlükler ya da içerikler.',
  'Stateless / in-memory': 'Durumsuz / bellekte',
  'No storage: state lives only while the process runs.':
    'Depolama yok: durum yalnızca süreç çalışırken yaşar.',
  'Pluggable storage interface': 'Takılabilir depolama arayüzü',
  'Letting users plug in their own storage behind one interface.':
    'Kullanıcıların tek bir arayüz arkasına kendi depolamalarını takmasını sağlamak.',
  'SQLite leaderboard API': "SQLite skor tablosu API'si",
  'High scores saved through a small API backed by SQLite.':
    "SQLite'a dayanan küçük bir API ile saklanan yüksek skorlar.",
  Authentication: 'Kimlik doğrulama',
  'Email + password': 'E-posta + parola',
  'Classic accounts you own; you handle hashing, resets and email delivery.':
    "Sahibi olduğunuz klasik hesaplar; hash'leme, sıfırlama ve e-posta gönderimi sizde.",
  'OAuth via provider (Google, GitHub…)': 'Sağlayıcıyla OAuth (Google, GitHub…)',
  'Sign-in with Google, GitHub and others; no passwords to store.':
    'Google, GitHub ve başkalarıyla oturum açma; saklanacak parola yok.',
  'Magic link / one-time code': 'Sihirli bağlantı / tek kullanımlık kod',
  'Passwordless sign-in by email link or code; needs reliable email delivery.':
    'E-posta bağlantısı ya da koduyla parolasız oturum; güvenilir e-posta gönderimi ister.',
  'Passkeys (WebAuthn)': 'Geçiş anahtarları (WebAuthn)',
  'Phishing-resistant sign-in with device keys; keep a fallback for older devices.':
    'Cihaz anahtarlarıyla kimlik avına dayanıklı oturum; eski cihazlar için yedek bırakın.',
  'Hosted sign-in UI and user management; quick to add, paid beyond the free tier.':
    'Barındırılan oturum arayüzü ve kullanıcı yönetimi; hızlı eklenir, ücretsiz katmandan sonra ücretli.',
  'Hosted identity with enterprise features; the cost grows with users.':
    'Kurumsal özellikli barındırılan kimlik; maliyet kullanıcıyla artar.',
  'Sign-in that pairs with a Supabase database and its row-level security.':
    'Supabase veritabanı ve satır düzeyi güvenliğiyle eşleşen oturum açma.',
  'Hosted sign-in for Firebase apps, including phone and social login.':
    'Firebase uygulamaları için telefon ve sosyal girişi de içeren barındırılan oturum açma.',
  'Company SSO (OIDC / SAML)': "Şirket SSO'su (OIDC / SAML)",
  "Business apps where staff sign in with the company's identity provider.":
    'Çalışanların şirketin kimlik sağlayıcısıyla oturum açtığı iş uygulamaları.',
  'API keys': 'API anahtarları',
  'Machine clients and integrations calling your API.':
    "API'nizi çağıran makine istemcileri ve entegrasyonlar.",
  'JWT bearer tokens': "JWT bearer token'ları",
  'Stateless API auth; a token is hard to revoke before it expires.':
    "Durumsuz API kimlik doğrulaması; token'ı süresi dolmadan iptal etmek zordur.",
  'Device biometrics / local lock': 'Cihaz biyometrisi / yerel kilit',
  'Locking a local app with fingerprint or face; no accounts.':
    'Yerel bir uygulamayı parmak izi ya da yüzle kilitlemek; hesap yok.',
  'Device-flow login / API token': "Cihaz akışıyla giriş / API token'ı",
  'CLIs that sign in through a browser, then keep a token.':
    "Tarayıcı üzerinden oturum açıp token saklayan CLI'lar.",
  'Per-device token / mTLS': 'Cihaz başına token / mTLS',
  'Each device proving itself to the backend with its own token or certificate.':
    "Her cihazın kendini backend'e kendi token'ı ya da sertifikasıyla kanıtlaması.",
  'Shared password gate': 'Ortak parola kapısı',
  'Hiding a site or game behind one shared password; not real accounts.':
    'Bir siteyi ya da oyunu tek ortak parolanın arkasına koymak; gerçek hesaplar değildir.',
  'Running the app and its services on any machine with Docker.':
    'Uygulamayı ve servislerini Docker olan her makinede çalıştırmak.',
  'Static hosting (GitHub Pages / Cloudflare Pages / Netlify)':
    'Statik barındırma (GitHub Pages / Cloudflare Pages / Netlify)',
  'Plain files served from a CDN; free or cheap, no server to maintain.':
    "CDN'den sunulan düz dosyalar; ücretsiz ya da ucuz, bakımı yapılacak sunucu yok.",
  'Next.js and frontend apps with a preview deploy per branch; usage-based pricing.':
    'Dal başına önizleme dağıtımıyla Next.js ve frontend uygulamaları; kullanıma göre ücret.',
  'Containers running close to users in several regions; you pay for running machines.':
    'Birkaç bölgede kullanıcılara yakın çalışan konteynerler; çalışan makineler için ödersiniz.',
  'VPS over SSH': 'SSH ile VPS',
  'Your own server: full control, but you patch, back up and monitor it.':
    'Kendi sunucunuz: tam denetim, ama yamalama, yedekleme ve izleme sizde.',
  'App stores (Google Play / App Store)': 'Uygulama mağazaları (Google Play / App Store)',
  'Reaching phone users; needs developer accounts and passing store review.':
    'Telefon kullanıcılarına ulaşmak; geliştirici hesabı ve mağaza incelemesi ister.',
  'GitHub Releases (binaries / installers)': 'GitHub Releases (programlar / kurulum dosyaları)',
  'Downloadable binaries and installers attached to tagged releases.':
    'Etiketli sürümlere eklenen indirilebilir programlar ve kurulum dosyaları.',
  'Package registry (npm / PyPI / crates.io)': 'Paket kayıt deposu (npm / PyPI / crates.io)',
  'Libraries and tools that people install with npm, pip or cargo.':
    'İnsanların npm, pip ya da cargo ile kurduğu kütüphaneler ve araçlar.',
  'Firmware flashing / OTA updates': 'Firmware yükleme / OTA güncellemeleri',
  'Flashing devices over USB, with OTA updates for devices in the field.':
    'Cihazlara USB ile yükleme, sahadaki cihazlara OTA güncellemesi.',
  'Language & runtime': 'Dil ve çalışma ortamı',
  'Types on top of JavaScript, running on Node; one language for UI and server.':
    "JavaScript üzerinde tipler, Node'da çalışır; arayüz ve sunucu için tek dil.",
  'TypeScript on Bun: fast installs and a built-in test runner; less mature than Node.':
    "Bun üzerinde TypeScript: hızlı kurulum ve yerleşik test aracı; Node'dan daha az olgun.",
  'No type-checking step; the quickest start for small sites and games.':
    'Tip kontrolü adımı yok; küçük siteler ve oyunlar için en hızlı başlangıç.',
  'A TypeScript UI with a Python backend for AI or data work.':
    "Yapay zekâ ya da veri işleri için Python backend'li TypeScript arayüzü.",
  'A TypeScript UI with a fast, compiled Go backend.': "Hızlı, derlenmiş Go backend'li TypeScript arayüzü.",
  'A TypeScript UI with Rust for native or performance-critical parts.':
    'Yerel ya da başarımın önemli olduğu parçalar için Rust kullanan TypeScript arayüzü.',
  'A TypeScript UI with Kotlin for Android-specific native code.':
    "Android'e özel yerel kod için Kotlin kullanan TypeScript arayüzü.",
  'AI, data and scripting work, with the largest library ecosystem for it.':
    'En büyük kütüphane ekosistemiyle yapay zekâ, veri ve betik işleri.',
  'Simple, fast compiled services and CLIs that ship as one binary.':
    "Tek dosya olarak dağıtılan basit, hızlı, derlenmiş servisler ve CLI'lar.",
  'Speed and memory safety without a garbage collector; a steep learning curve.':
    'Çöp toplayıcı olmadan hız ve bellek güvenliği; dik bir öğrenme eğrisi.',
  'C# teams: strong tooling and a fast runtime on every OS.':
    'C# ekipleri: her işletim sisteminde güçlü araçlar ve hızlı çalışma ortamı.',
  'JVM teams and enterprise systems with a mature library ecosystem.':
    'Olgun kütüphane ekosistemiyle JVM ekipleri ve kurumsal sistemler.',
  'Flutter apps: one language for all their platforms.':
    'Flutter uygulamaları: tüm platformları için tek dil.',
  'Shell glue for system steps, with Python for the real logic.':
    'Sistem adımları için kabuk betikleri, asıl mantık için Python.',
  'Bash / POSIX shell': 'Bash / POSIX kabuğu',
  'Short automation on any Unix machine, with nothing to install.':
    'Her Unix makinesinde, hiçbir şey kurmadan kısa otomasyon.',
  'Microcontrollers and native code with full hardware control; memory is managed by hand.':
    'Tam donanım denetimiyle mikrodenetleyiciler ve yerel kod; bellek elle yönetilir.',
  'Embedded Rust (Embassy)': 'Gömülü Rust (Embassy)',
  'Memory-safe firmware with async tasks (Embassy); a younger ecosystem than C.':
    "Asenkron görevlerle (Embassy) bellek güvenli firmware; C'den genç bir ekosistem.",
  'Highly concurrent, fault-tolerant services on the BEAM virtual machine.':
    'BEAM sanal makinesinde çok eşzamanlı, hataya dayanıklı servisler.',
  'Games in the Godot engine; GDScript is quick to write, C# runs faster.':
    'Godot motorunda oyunlar; GDScript hızlı yazılır, C# daha hızlı çalışır.',
  Styling: 'Stil',
  'Utility classes in the markup; fast to build with consistent spacing and colours.':
    'İşaretlemede yardımcı sınıflar; tutarlı boşluk ve renklerle hızlı geliştirme.',
  'Tailwind plus accessible components copied into your repo, which you own and edit.':
    'Tailwind ve deponuza kopyalanan, sahibi olup düzenlediğiniz erişilebilir bileşenler.',
  'Unstyled accessible Radix primitives, styled with Tailwind.':
    'Tailwind ile biçimlendirilen, stilsiz ve erişilebilir Radix bileşenleri.',
  'Modern CSS + design tokens': 'Modern CSS + tasarım değişkenleri',
  'Hand-written CSS with variables for colours and spacing; no dependency.':
    'Renkler ve boşluklar için değişkenli, elle yazılmış CSS; bağımlılık yok.',
  'Plain CSS scoped per component, so class names never clash.':
    'Sınıf adları çakışmasın diye bileşene özel düz CSS.',
  'Plain CSS': 'Düz CSS',
  'One or a few stylesheets: the simplest option, nothing to install.':
    'Bir ya da birkaç stil dosyası: en basit seçenek, kurulacak bir şey yok.',
  'A complete React component kit with hooks and theming; a less custom look.':
    "Hook'ları ve temalarıyla eksiksiz React bileşen takımı; daha az özgün görünüm.",
  "Google's Material Design components for React; heavy but complete.":
    "Google'ın React için Material Design bileşenleri; ağır ama eksiksiz.",
  'ANSI / Rich terminal output': 'ANSI / Rich terminal çıktısı',
  'Colours, tables and progress bars in the terminal.': 'Terminalde renkler, tablolar ve ilerleme çubukları.',
  'Default docs theme': 'Varsayılan belge teması',
  "The docs tool's default theme; no design work needed.":
    'Belge aracının varsayılan teması; tasarım işi gerekmez.',
  Testing: 'Test',
  'Unit tests in Vitest plus end-to-end tests in real browsers with Playwright.':
    'Vitest ile birim testleri ve Playwright ile gerçek tarayıcılarda uçtan uca testler.',
  'Component tests that check behaviour the way a user sees it.':
    'Davranışı kullanıcının gördüğü gibi kontrol eden bileşen testleri.',
  'Playwright end-to-end': 'Playwright uçtan uca',
  'End-to-end tests in real browsers only; slower, but high confidence.':
    'Yalnızca gerçek tarayıcılarda uçtan uca testler; daha yavaş ama güveni yüksek.',
  'The long-standing Jest unit setup, with Cypress for browser tests.':
    'Köklü Jest birim testi düzeni, tarayıcı testleri için Cypress ile.',
  'Fast unit tests for TypeScript, compatible with the Jest API.':
    "Jest API'siyle uyumlu, TypeScript için hızlı birim testleri.",
  "Python's standard test runner, with fixtures and plugins.":
    "Fixture'ları ve eklentileriyle Python'un standart test aracı.",
  'Pytest for the Python API, Vitest for the UI and Playwright end to end.':
    "Python API'si için Pytest, arayüz için Vitest, uçtan uca için Playwright.",
  "Go's built-in tests and benchmarks; nothing to install.":
    "Go'nun yerleşik testleri ve ölçümleri; kurulacak bir şey yok.",
  "Rust's built-in unit, integration and doc tests.":
    "Rust'ın yerleşik birim, entegrasyon ve belge testleri.",
  'PlatformIO unit tests (host)': 'PlatformIO birim testleri (bilgisayarda)',
  'Firmware logic tested on your computer, without the board.':
    'Kart olmadan, bilgisayarınızda test edilen firmware mantığı.',
  'HTML validation + link check': 'HTML doğrulama + bağlantı kontrolü',
  'Static sites: validate the HTML and catch broken links.':
    "Statik siteler: HTML'i doğrulayın ve kırık bağlantıları yakalayın.",
  'Latest Stable / LTS (Recommended)': 'En son kararlı / LTS (önerilen)',
  'Use current stable / LTS releases without pinning legacy versions':
    'Eski sürümlere sabitlemeden güncel kararlı / LTS sürümleri kullanın',
  'Bleeding Edge / Latest Release': 'En yeni sürüm',
  'Target the newest upstream language & framework releases':
    "Dilin ve framework'ün en yeni sürümlerini hedefleyin",
  'Environment Default (Auto-Detect)': 'Ortam varsayılanı (otomatik algıla)',
  'Use the runtime versions installed in the runner environment':
    'Runner ortamında kurulu sürümleri kullanın',
  'Version-Agnostic (Unconstrained)': 'Sürümden bağımsız (kısıtsız)',
  'Do not specify version constraints in blueprint': 'Planda sürüm kısıtı belirtmeyin',
  'Needs you: {label}': 'Sizi bekliyor: {label}',
  'Ready to review: {label}': 'İncelemeye hazır: {label}',
  'Run "{label}" finished its turn. Look at its changes, then merge or send them back.':
    '"{label}" çalıştırması turunu bitirdi. Değişikliklerine bakın, sonra birleştirin ya da geri gönderin.',
  'Run "{label}" waited {minutes} minutes on a permission prompt or a stalled turn with nobody there, so it was stopped.':
    '"{label}" çalıştırması bir izin isteminde ya da takılmış bir turda {minutes} dakika bekledi ve kimse olmadığı için durduruldu.',
  'Run "{label}" failed: {detail}': '"{label}" çalıştırması başarısız oldu: {detail}',
  'Run "{label}" failed.': '"{label}" çalıştırması başarısız oldu.',
  'Run "{label}" cannot finish its ticket and needs you: no details given.':
    '"{label}" çalıştırması görevini bitiremiyor ve sizi bekliyor: ayrıntı verilmedi.',
  'The factory chain paused after failing ticket runs; fix the cause and turn on Start ready tasks automatically.':
    'Fabrika, başarısız görev çalıştırmalarından sonra duraklatıldı; nedeni giderip "Hazır görevleri otomatik başlat" ayarını açın.',
  'Its runs wait until {resumeAt}; other providers keep running.':
    'Çalıştırmaları {resumeAt} saatine kadar bekler; diğer sağlayıcılar çalışmaya devam eder.',
  'Its runs resume. Active slots: {busy}/{max}, queued: {queued}.':
    'Çalıştırmaları devam ediyor. Dolu yer: {busy}/{max}, sırada: {queued}.',
  'Notifications are connected and working.': 'Bildirimler bağlı ve çalışıyor.',
  'You get one here when an agent needs you.':
    'Bir ajanın size ihtiyacı olduğunda burada bildirim alırsınız.',
  'configure a notification URL first': 'önce bir bildirim adresi ayarlayın',
  '{label} is released.': '{label} yayımlandı.',
  'Open the Git page to see what stopped it.': 'Neyin durdurduğunu görmek için Git sayfasını açın.',
  'Merge failed': 'Birleştirme başarısız',
  Frontend: 'Frontend',
  Backend: 'Backend',
  'this download link has expired': 'bu indirme bağlantısının süresi doldu',
  'no such backup': 'böyle bir yedek yok',
  'A backup is being restored. Try again once Emberline has restarted.':
    'Bir yedek geri yükleniyor. Emberline yeniden başladıktan sonra tekrar dene.',
  '{name} is being deployed. Wait until that is over, then restore the backup.':
    '{name} şu anda yayınlanıyor. Bitmesini bekle, sonra yedeği geri yükle.',
  'A backup is being made or restored. Try again in a moment.':
    'Şu anda bir yedek alınıyor ya da geri yükleniyor. Birazdan yeniden deneyin.',
  'Could not make the backup: {error}': 'Yedek alınamadı: {error}',
  'The backup was not copied to its second place': 'Yedek ikinci yerine kopyalanamadı',
  'The backup could not be copied to {folder}: {error}': 'Yedek {folder} klasörüne kopyalanamadı: {error}',
  'The Git history of {name} could not be copied: {error}':
    '{name} projesinin Git geçmişi kopyalanamadı: {error}',
  'the server has too little free space for it': 'sunucuda bunun için yeterli boş yer yok',
  'There is no space left in the second place.': 'İkinci yerde boş alan kalmadı.',
  'The backup could not be written to the server. Check that this login may write to the folder, and that there is space.':
    'Yedek sunucuya yazılamadı. Bu kullanıcının klasöre yazabildiğini ve yer olduğunu kontrol edin.',
  'This folder is in Emberline’s own data. Choose one on another disk.':
    "Bu klasör Emberline'ın kendi verilerinin içinde. Başka bir diskte bir klasör seçin.",
  'Emberline cannot see this folder. In Docker, add it to the core service as a volume first.':
    "Emberline bu klasörü göremiyor. Docker'da önce core servisine volume olarak ekleyin.",
  'Emberline cannot write to this folder: {error}': 'Emberline bu klasöre yazamıyor: {error}',
  'This login may not write to that folder on the server.': 'Bu kullanıcı sunucudaki o klasöre yazamıyor.',
  '{folder} is not connected now.': '{folder} şu anda bağlı değil.',
  'The folder for the copies cannot be read on the server.': 'Sunucudaki kopya klasörü okunamıyor.',
  'This copy is not in the second place any more.': 'Bu kopya artık ikinci yerde değil.',
  'The copy did not arrive whole. Try again.': 'Kopya eksiksiz ulaşmadı. Yeniden deneyin.',
  'The copy holds no branch.': 'Kopyada hiç dal yok.',
  'Another copy is being brought back. Wait until it is done.':
    'Başka bir kopya geri getiriliyor. Bitmesini bekleyin.',
  'This project has its folder. Its copy is not needed.': 'Bu projenin klasörü yerinde. Kopyasına gerek yok.',
  'Give the new project a name.': 'Yeni projeye bir ad verin.',
  'Another project has this name.': 'Bu adda başka bir proje var.',
  'There is a folder {name} already.': '{name} adında bir klasör zaten var.',
  'Another project took this name meanwhile. The code is in the folder {slug}.':
    'Bu adı bu arada başka bir proje aldı. Kod {slug} klasöründe.',
  'The server has too little free space for it.': 'Sunucuda bunun için yeterli boş yer yok.',
  'This folder has a version history already.': 'Bu klasörün zaten bir sürüm geçmişi var.',
  'The files in this folder have changed since. Look at the list again.':
    'Bu klasördeki dosyalar bu arada değişti. Listeye yeniden bakın.',
  '{folder} is not connected now, so the backup was not copied there.':
    '{folder} şu anda bağlı değil, bu yüzden yedek oraya kopyalanmadı.',
  'The server has too little free space for this backup.': 'Sunucuda bu yedek için yeterli boş alan yok.',
  'Send the backup file.': 'Yedek dosyasını gönderin.',
  'Write the folder with its full path, such as /backups.': 'Klasörü tam yoluyla yazın, örneğin /backups.',
  'Emberline’s backups are copied to this server. Choose another place in Settings, under Backups, first.':
    "Emberline'ın yedekleri bu sunucuya kopyalanıyor. Önce Ayarlar'da, Yedekler altında başka bir yer seçin.",
  '{count} task is still running. Wait for it or stop it, then restore the backup.':
    '{count} görev hâlâ çalışıyor. Bitmesini bekleyin ya da durdurun, sonra yedeği geri yükleyin.',
  '{count} tasks are still running. Wait for them or stop them, then restore the backup.':
    '{count} görev hâlâ çalışıyor. Bitmelerini bekleyin ya da durdurun, sonra yedeği geri yükleyin.',
  'This backup is damaged or is not an Emberline database, so nothing was changed.':
    'Bu yedek bozuk ya da bir Emberline veritabanı değil; hiçbir şey değiştirilmedi.',
  'This backup comes from a newer Emberline. Update Emberline first, then restore it.':
    "Bu yedek daha yeni bir Emberline sürümünden. Önce Emberline'ı güncelleyin, sonra geri yükleyin.",
  'The secrets in this backup were encrypted with another secrets key, so nothing was changed. Restoring it needs the key it was made with.':
    'Bu yedekteki gizli bilgiler başka bir gizli anahtarla şifrelenmiş; hiçbir şey değiştirilmedi. Geri yüklemek için yedeğin alındığı anahtar gerekir.',
  'Problems found': 'Sorunlar bulundu',
  'The app was not tested': 'Uygulama test edilmedi',
  'The check changed files': 'Kontrol dosya değiştirdi',
  'The check gave no result': 'Kontrol sonuç vermedi',
  'the check found problems: {found}': 'kontrol sorunlar buldu: {found}',
  'the check found problems': 'kontrol sorunlar buldu',
  'Fix the problems': 'Sorunları düzelt',
  'Ask the agent to fix them and check the app again.':
    'Ajandan bunları düzeltmesini ve uygulamayı yeniden kontrol etmesini isteyin.',
  'Check again': 'Yeniden kontrol et',
  'Ask the agent to try once more.': 'Ajandan bir kez daha denemesini isteyin.',
  'Ask the agent to open the app this time.': 'Ajandan bu kez uygulamayı açmasını isteyin.',
  'Ask the agent to check the app and report the result.':
    'Ajandan uygulamayı kontrol etmesini ve sonucu bildirmesini isteyin.',
  'The agent reported that the check passed, but it never opened the browser.':
    'Ajan kontrolün başarılı olduğunu bildirdi, ama tarayıcıyı hiç açmadı.',
  'the agent reported that the check passed, but it never opened the browser':
    'ajan kontrolün başarılı olduğunu bildirdi ama tarayıcıyı hiç açmadı',
  'the agent could not test the app: {summary}': 'ajan uygulamayı test edemedi: {summary}',
  'the agent could not sign in to the app: {summary}': 'ajan uygulamada oturum açamadı: {summary}',
  'the agent could not sign in to the app': 'ajan uygulamada oturum açamadı',
  'Test accounts': 'Test hesapları',
  'Save a login the agent can use, then let it check again.':
    'Ajanın kullanabileceği bir oturum bilgisi kaydedin, sonra yeniden kontrol ettirin.',
  'This project has a test account with that name already.': 'Bu projede bu adda bir test hesabı zaten var.',
  'A project can have up to {n} test accounts.': 'Bir projede en fazla {n} test hesabı olabilir.',
  'This project has no such test account.': 'Bu projede böyle bir test hesabı yok.',
  'the agent could not test the app': 'ajan uygulamayı test edemedi',
  'the agent has no browser tools, so it could not look at the app; hand the task to another agent, or turn Playwright on for its role in Settings':
    "ajanın tarayıcı araçları yok, bu yüzden uygulamaya bakamadı; görevi başka bir ajana devredin ya da Ayarlar'da rolü için Playwright'ı açın",
  'the agent ended without saying how the check went; its answer may tell more':
    'ajan kontrolün nasıl geçtiğini söylemeden sonlandı; yanıtı daha fazlasını söyleyebilir',
  'There is no such persona.': 'Böyle bir rol yok.',
  'There is no persona "{persona}".': '"{persona}" adında bir rol yok.',
  'There is no such persona to copy.': 'Kopyalanacak böyle bir rol yok.',
  'There is already a persona called {label}.': '{label} adında bir rol zaten var.',
  'Emberline keeps up to {count} added personas.': 'Emberline eklenen en çok {count} rol tutar.',
  'Write what this persona should do.': 'Bu rolün ne yapması gerektiğini yazın.',
  'Only a predefined persona can be reset.': 'Yalnızca hazır gelen bir rol özgün hâline döndürülebilir.',
  'Emberline needs {label} itself. You can edit it instead.':
    "{label} rolü Emberline'ın kendisine gerekir. Onu silmek yerine düzenleyebilirsiniz.",
  'Pick another persona to take over its open tasks.': 'Açık görevlerini devralacak başka bir rol seçin.',
  'No agent is ready. Install and sign in to one under Agents.':
    'Hazır bir ajan yok. Ajanlar bölümünde birini kurup oturum açın.',
  'A suggestion needs Claude, Antigravity or a model on your own server. The ready-made setups work without one.':
    'Öneri için Claude, Antigravity ya da kendi sunucunuzda bir model gerekir. Hazır ayarlar bunlar olmadan da çalışır.',
  'No suggestion came back: {reason}': 'Öneri gelmedi: {reason}',

  // Branches of a run (tickets/branches.ts)
  'This run cannot be branched any more. Only the agent now at an open task can be, before its work is merged.':
    'Bu çalıştırmadan artık dal açılamaz. Yalnızca açık bir görevdeki güncel ajandan, işi birleştirilmeden önce açılabilir.',
  'The checks of this run are going. Branch it once they are through.':
    'Bu çalıştırmanın kontrolleri sürüyor. Bitince dal açın.',
  'This point is no longer there. Look at the run again.': 'Bu nokta artık yok. Çalıştırmaya yeniden bakın.',
  'The files of this point could not be saved.': 'Bu noktanın dosyaları kaydedilemedi.',
  'The conversation could not be copied up to this point: {why}':
    'Konuşma bu noktaya kadar kopyalanamadı: {why}',

  // Two agents on one task (tickets/contenders.ts)
  'Two agents worked on this task. Keep one of the two results first; only that one can be merged.':
    'Bu görevde iki ajan çalıştı. Önce iki sonuçtan birini tutun; yalnızca o birleştirilebilir.',
  'Two agents work on this task. Keep one of the two results first.':
    'Bu görevde iki ajan çalışıyor. Önce iki sonuçtan birini tutun.',
  'Two agents can work only on a task that changes files.':
    'İki ajan yalnızca dosya değiştiren bir görevde çalışabilir.',
  'Two agents need a git repository, so that each can work on a branch of its own.':
    'Her birinin kendi dalında çalışabilmesi için iki ajana bir git deposu gerekir.',
  'Choose two different agents, or two models of one agent.':
    'İki farklı ajan ya da bir ajanın iki modelini seçin.',
  'There are no two results to choose from.': 'Aralarından seçilecek iki sonuç yok.',
  'Another agent took over this result. Look at both again.':
    'Bu sonucu başka bir ajan devraldı. İkisine yeniden bakın.',
  'Both agents on "{label}" are finished. Compare their results and keep one.':
    '"{label}" görevindeki iki ajan da bitirdi. Sonuçlarını karşılaştırıp birini tutun.',
  'the result of this run was not kept': 'bu çalıştırmanın sonucu tutulmadı',

  // Pull request feedback (forge/pr-feedback.ts)
  'This feedback was sent already, or changed since. Look at it again.':
    'Bu geri bildirim zaten gönderildi ya da o zamandan beri değişti. Yeniden bakın.',
  'The pull request is not open any more.': 'Pull request artık açık değil.',
  'The feedback is too long to send.': 'Geri bildirim gönderilemeyecek kadar uzun.',
  'The agent is still at work. Push once it is finished.': 'Ajan hâlâ çalışıyor. Bitince push yapın.',
  'This run has no pull request whose feedback can be read.':
    "Bu çalıştırmanın geri bildirimi okunabilecek bir pull request'i yok.",
  '{server} did not return the pull request: {why}': "{server} pull request'i döndürmedi: {why}",
  '{server} did not return the pull request ({why})': "{server} pull request'i döndürmedi ({why})",
  'Pull request #{number} needs you': 'Pull request #{number} sizi bekliyor',
  'The agent got {rounds} rounds of feedback in a row, and there is more. Emberline stopped sending it.':
    'Ajan art arda {rounds} tur geri bildirim aldı ve dahası var. Emberline göndermeyi durdurdu.',
  "The agent's fix could not be pushed: {message}": 'Ajanın düzeltmesi push edilemedi: {message}',

  // A feature planned across a group (tickets/service.ts, project-groups/plan.ts)
  'The plan is ready': 'Plan hazır',
  'No plan came out': 'Plan çıkmadı',
  'nothing starts before you add its tasks': 'görevlerini ekleyene kadar hiçbir şey başlamaz',
  'Look at the plan': 'Plana bak',
  'Ask for the plan': 'Planı iste',
  'Ask the agent to write the plan again.': 'Ajandan planı yeniden yazmasını isteyin.',
  'the agent stopped without a plan': 'ajan plan yapmadan durdu',
  'the plan could not be used: {problem}': 'plan kullanılamadı: {problem}',
  'every task in it exists already': 'içindeki görevlerin hepsi zaten var',
  'the group does not exist any more': 'grup artık yok',
  'This group has no projects yet.': 'Bu grupta henüz proje yok.',
  'This plan is not open any more.': 'Bu plan artık açık değil.',
  'The agent still works on this plan. Stop its run first.':
    'Ajan hâlâ bu plan üzerinde çalışıyor. Önce çalıştırmasını durdurun.',
  'The agent still works on this plan. Wait until it is done.':
    'Ajan hâlâ bu plan üzerinde çalışıyor. Bitmesini bekleyin.',
  'The plan has changed. Look at it again before you add its tasks.':
    'Plan değişti. Görevlerini eklemeden önce yeniden bakın.',
  'A project of this plan is not in the group any more. Leave its tasks out, or ask for changes.':
    'Bu plandaki bir proje artık grupta değil. Görevlerini çıkarın ya da değişiklik isteyin.',
  'Tasks do not start by themselves in {projects}. Add the tasks to the boards and start them there.':
    'Görevler {projects} içinde kendiliğinden başlamıyor. Görevleri panolara ekleyip orada başlatın.',
  '{agent} reported an error: {reason}': '{agent} bir hata bildirdi: {reason}',
  'Pick a model of this agent.': 'Bu ajanın bir modelini seçin.',
  'The assistant is off. Turn it on in Settings.': "Asistan kapalı. Ayarlar'dan açın.",
  'The assistant still answers your last message.': 'Asistan hâlâ son mesajınızı yanıtlıyor.',
  'Only the last answer can be asked for again.': 'Yalnızca son yanıt yeniden istenebilir.',
  'This proposal has changed. Look at it again.': 'Bu öneri değişti. Yeniden bakın.',
  'Its answer had an address of the app that Emberline does not know.':
    'Cevabında uygulamanın Emberline’ın bilmediği bir adresi vardı.',
  'This proposal is not open any more.': 'Bu öneri artık açık değil.',
  'This message does not exist any more.': 'Bu mesaj artık yok.',
  'This file does not exist any more.': 'Bu dosya artık yok.',
  'These files are larger than 2 GB together. Choose fewer.':
    'Bu dosyalar birlikte 2 GB’tan büyük. Daha az dosya seçin.',
  'Write a message or attach a file.': 'Bir mesaj yazın veya dosya ekleyin.',
  '{name} is not a picture that can be shown.': '{name} gösterilebilecek bir resim değil.',
  '{name} is no longer there. Attach it again.': '{name} artık yok. Yeniden ekleyin.',
  'You stopped this answer.': 'Bu yanıtı siz durdurdunuz.',
  '{name} timed out': '{name} zamanında yanıt vermedi',
  'Emberline restarted before the answer came.': 'Yanıt gelmeden Emberline yeniden başladı.',
  'No agent is ready to answer. Choose one in Settings, under Assistant.':
    "Yanıtlamaya hazır bir ajan yok. Ayarlar'da, Asistan altında birini seçin.",
  'No answer came: {reason}.': 'Yanıt gelmedi: {reason}.',
  'the assistant reached its token limit for today': 'asistan bugünkü token limitine ulaştı',
  '{model} is at its usage limit or not ready': '{model} kullanım limitinde ya da hazır değil',
  'the model server of {model} was removed, so choose another model for the assistant':
    '{model} modelinin sunucusu kaldırıldı, bu yüzden asistan için başka bir model seçin',
  '{agent} cannot answer here': '{agent} burada yanıt veremez',
  '{agent} used a tool, so its answer was left out': '{agent} bir araç kullandı, bu yüzden yanıtı alınmadı',
  'It named a group that does not exist.': 'Var olmayan bir grubu adlandırdı.',
  'It proposed a step without saying what to do.': 'Ne yapılacağını söylemeden bir adım önerdi.',
  'It proposed too many tasks at once.': 'Bir seferde çok fazla görev önerdi.',
  'It named a project that this chat is not about.': 'Bu sohbetin konusu olmayan bir projeyi adlandırdı.',
  'There is no agent named {agent}.': '{agent} adında bir ajan yok.',
  '{agent} is not ready for this project. Set it up in Settings, under Agents, or ask for another agent.':
    "{agent} bu proje için hazır değil. Ayarlar'da, Ajanlar altında kurun ya da başka bir ajan isteyin.",
  'No agent that is ready offers the model {model}.': 'Hazır olan hiçbir ajan {model} modelini sunmuyor.',
  '{agent} is at its usage limit. Ask for another agent, or try again later.':
    '{agent} kullanım limitinde. Başka bir ajan isteyin ya da daha sonra yeniden deneyin.',
  'A new project starts with its first task. Say what it should do.':
    'Yeni bir proje ilk göreviyle başlar. Ne yapacağını söyleyin.',
  'It was not clear whether the work is for a new project. Say it once more.':
    'İşin yeni bir proje için olup olmadığı belli değildi. Bir kez daha söyleyin.',
  'This project uses only local models. Ask for a new project in the chat about all projects.':
    'Bu proje yalnızca yerel modeller kullanıyor. Yeni projeyi tüm projeler sohbetinde isteyin.',
  'A new project has no server to deploy to yet. Choose one on its Git page, under Deploy, once it is there.':
    'Yeni projenin henüz yayınlanacağı bir sunucu yok. Proje oluşunca Git sayfasında, Yayınla altında bir sunucu seçin.',
  'It named a task that does not exist.': 'Var olmayan bir görevi adlandırdı.',
  'It proposed a step that Emberline does not know.': "Emberline'ın bilmediği bir adım önerdi.",
  'It named a persona that does not exist.': 'Var olmayan bir personayı adlandırdı.',
  'Its tasks wait for each other in a circle.': 'Görevleri birbirini döngü hâlinde bekliyor.',
  'The commit has no files to deploy.': "Commit'te yayınlanacak dosya yok.",
  'A file of the commit could not be read. Try again.': "Commit'in bir dosyası okunamadı. Yeniden deneyin.",
  'The project is too large to send: at most 100,000 files, 1 GB together and 256 MB each.':
    'Proje gönderilemeyecek kadar büyük: en fazla 100.000 dosya, toplam 1 GB ve dosya başına 256 MB.',
  'The name of this file cannot be sent: {file}': 'Bu dosyanın adı gönderilemiyor: {file}',
  'The project has a folder .emberline-deploy, which Emberline uses on the server.':
    "Projede, Emberline'ın sunucuda kullandığı .emberline-deploy klasörü var.",
  'Another deploy to this folder is going on.': 'Bu klasöre başka bir yayın sürüyor.',
  'The server stopped in the middle of it.': 'Sunucu işin ortasında durdu.',
  'The files did not arrive whole.': 'Dosyalar eksiksiz ulaşmadı.',
  'On the server this is a folder, but in the project it is a file: {path}':
    'Bu, sunucuda bir klasör ama projede bir dosya: {path}',
  'The files that are there could not be saved first, so nothing was replaced.':
    'Oradaki dosyalar önce saklanamadı, bu yüzden hiçbir şey değiştirilmedi.',
  'The files could not be put in place.': 'Dosyalar yerine konamadı.',
  'The command took too long and was stopped.': 'Komut çok uzun sürdü ve durduruldu.',
  'The command failed (exit code {code}).': 'Komut başarısız oldu (çıkış kodu {code}).',
  'The address did not answer.': 'Adres yanıt vermedi.',
  'The deploy failed on the server.': 'Yayın sunucuda başarısız oldu.',
  'A backup made during this deploy was restored.': 'Bu yayın sırasında alınmış bir yedek geri yüklendi.',
  'Emberline restarted before everything was sent.': 'Her şey gönderilmeden Emberline yeniden başladı.',
  'Wait until the deploy to this server is over.': 'Bu sunucudaki yayın bitene kadar bekleyin.',
  'This folder belongs to another project: {project}': 'Bu klasör başka bir projeye ait: {project}',
  'A project has at most {count} places.': 'Bir projenin en çok {count} yeri olabilir.',
  'Another place of this project has this name already.':
    'Bu projenin başka bir yeri bu adı zaten kullanıyor.',
  'Another place of this project uses this folder already.':
    'Bu projenin başka bir yeri bu klasörü zaten kullanıyor.',
  'It named a place that the project does not have.': 'Projede olmayan bir yer adı verdi.',
  'This project is being deployed already.': 'Bu proje zaten yayınlanıyor.',
  'Choose a server for this project first.': 'Önce bu proje için bir sunucu seçin.',
  'The place has changed since you looked. Look at it again.':
    'Siz baktıktan sonra yer değişti. Yeniden bakın.',
  'The command has changed since you looked. Look at it again.':
    'Siz baktıktan sonra komut değişti. Yeniden bakın.',
  '{branch} has changed since you looked. Look at it again.':
    'Siz baktıktan sonra {branch} değişti. Yeniden bakın.',
  'The files could not be written to the server. Check that this login may write to the folder, and that there is space.':
    'Dosyalar sunucuya yazılamadı. Bu kullanıcının klasöre yazabildiğini ve yeterli yer olduğunu kontrol edin.',
  'The deploy could not start on the server.': 'Yayın sunucuda başlatılamadı.',
  'Emberline cannot see how it ended: {reason}': 'Emberline nasıl bittiğini göremiyor: {reason}',
  'Its folder on the server is not there any more.': 'Sunucudaki klasörü artık yok.',
  'It did not come to an end on the server.': 'Sunucuda bir sonuca ulaşmadı.',
  'There is a server with this name already.': 'Bu adda bir sunucu zaten var.',
  'There can be up to {max} servers.': 'En fazla {max} sunucu olabilir.',
  'The server shows another key than the one you trusted, so Emberline did not sign in.':
    'Sunucu, güvendiğinizden farklı bir anahtar gösteriyor, bu yüzden Emberline bağlanmadı.',
  'Compare the server’s key first, in Settings under Servers.':
    "Önce Ayarlar'da, Sunucular altında sunucunun anahtarını karşılaştırın.",
  'The server did not take Emberline’s key. Add the line shown in Settings, under Servers, to its authorized_keys.':
    "Sunucu Emberline'ın anahtarını kabul etmedi. Ayarlar'da, Sunucular altında gösterilen satırı sunucunun authorized_keys dosyasına ekleyin.",
  '{server} did not answer in time.': '{server} zamanında yanıt vermedi.',
  'There is no server named {host}.': '{host} adında bir sunucu yok.',
  '{server} could not be reached ({code}).': '{server} sunucusuna ulaşılamadı ({code}).',
  '{server} closed the connection.': '{server} bağlantıyı kapattı.',
  'Emberline could not read its key for this server.': 'Emberline bu sunucu için anahtarını okuyamadı.',
  'The connection to {server} broke off.': '{server} ile bağlantı koptu.',
  'The server lets this login run no commands.': 'Sunucu bu kullanıcının komut çalıştırmasına izin vermiyor.',
  'Look at what is deployed first, then say yes to it.': 'Önce neyin yayınlanacağına bakın, sonra onaylayın.',
  'This project has no server to deploy to yet. Choose one on its Git page, under Deploy.':
    'Bu projenin henüz yayınlanacağı bir sunucu yok. Git sayfasında, Yayınla altında bir sunucu seçin.',
  'Deployed: {name}': 'Yayınlandı: {name}',
  'Could not deploy: {name}': 'Yayınlanamadı: {name}',
  'The new version runs on {server}.': 'Yeni sürüm {server} üzerinde çalışıyor.',
  'The new version runs on {server}, but files are missing there: Git holds only a reference to them.':
    'Yeni sürüm {server} üzerinde çalışıyor ama orada eksik dosyalar var: Git bunların yalnızca adresini tutuyor.',
  'Emberline {version} is out': 'Emberline {version} çıktı',
  'Open Updates to read what is new and how to update.':
    'Yenilikleri ve nasıl güncelleneceğini okumak için Güncellemeler sayfasını açın.',
  'All of its tasks are done. It is being deployed now.': 'Bütün görevleri bitti. Şimdi yayınlanıyor.',
  'All of its tasks are done. The deploy waits for your yes.':
    'Tüm görevleri bitti. Yayın onayınızı bekliyor.',
  'Write the folder with its full path, such as /srv/shop or ~/shop.':
    'Klasörü tam yoluyla yazın, örneğin /srv/shop ya da ~/shop.',
  'Write an address that begins with http:// or https://.':
    'http:// ya da https:// ile başlayan bir adres yazın.',
  'Write a name or an IPv4 address, such as 192.168.1.20.':
    'Bir ad ya da IPv4 adresi yazın, örneğin 192.168.1.20.',
  'Write a name of up to 40 letters, digits and spaces.':
    'En çok 40 harf, rakam ve boşluktan oluşan bir ad yazın.',
  'Write the address of the archive, beginning with https://.':
    'Arşivin https:// ile başlayan adresini yazın.',
  'A SHA-256 checksum has 64 characters, 0 to 9 and a to f.':
    "SHA-256 sağlama toplamı, 0-9 ve a-f'den oluşan 64 karakterdir.",
  'Write the program folder as it is in the archive, such as bin.':
    'Program klasörünü arşivde olduğu gibi yazın, örneğin bin.',
  'Write the variable as NAME=value.': 'Değişkeni AD=değer biçiminde yazın.',
  'An SDK cannot set this variable.': 'Bir SDK bu değişkeni ayarlayamaz.',
  'There is an SDK named {name} already. Remove it first.':
    '{name} adında bir SDK zaten var. Önce onu kaldırın.',
  'Another SDK sets {name} already.': '{name} değişkenini başka bir SDK zaten ayarlıyor.',
  '{label} install is still running; wait for it to finish': '{label} hâlâ kuruluyor; bitmesini bekleyin',
  'The runner could not do this.': 'Runner bunu yapamadı.',
  'no such SDK': 'böyle bir SDK yok',
  'Write the name you sign in to the server with.': 'Sunucuya girdiğiniz kullanıcı adını yazın.',
  'Planned, nothing changed yet': 'Planladı, henüz bir şey değişmedi',
  'this task was started as Plan only, so the agent could look at the project but not change it':
    'bu görev Yalnızca plan olarak başlatıldı; ajan projeye bakabildi ama onu değiştiremedi',
  'Start the work': 'İşe başlat',
  'Lets the agent change files and run commands, and asks it to carry out the plan.':
    'Ajanın dosyaları değiştirmesine ve komut çalıştırmasına izin verir ve ondan planı uygulamasını ister.',
  'Move {ticketKey} to Done, if the plan is all you wanted.':
    'İstediğiniz yalnızca plansa {ticketKey} görevini Bitti yapar.',
  '{agentName} is not signed in, or its sign-in has expired. Sign in again, and this task goes on by itself.':
    '{agentName} için oturum açılmamış ya da oturumun süresi dolmuş. Yeniden oturum açın; bu görev kendiliğinden devam eder.',
  'A restart cut this task off. It goes on by itself.':
    'Bir yeniden başlatma bu görevi yarıda kesti. Görev kendiliğinden devam ediyor.',
  'Restarts cut this task off several times in a row, so it no longer goes on by itself.':
    'Yeniden başlatmalar bu görevi art arda birkaç kez yarıda kesti; artık kendiliğinden devam etmiyor.',
  'You closed its terminal, so the agent stopped.': 'Terminalini kapattınız, bu yüzden ajan durdu.',
  'The agent is signed in again. This task goes on by itself.':
    'Ajan için yeniden oturum açıldı. Bu görev kendiliğinden devam ediyor.',
  'The agent is signed in again, so the factory goes on by itself.':
    'Ajan için yeniden oturum açıldı; fabrika kendiliğinden devam ediyor.',
  'The checks could not run and are tried again by themselves: {message}':
    'Kontroller çalıştırılamadı ve kendiliğinden yeniden denenecek: {message}',
  "{agentName}'s account has no usage left. Continue with another agent, or add credit to the account and try again.":
    '{agentName} hesabında kullanım hakkı kalmadı. Başka bir ajanla devam edin ya da hesaba kredi ekleyip yeniden deneyin.',
  '{agentName} does not offer the chosen model any more. Continue with another agent or model.':
    '{agentName} seçilen modeli artık sunmuyor. Başka bir ajan ya da modelle devam edin.',
  'Your model server could not be used. Check that it is on and has the model, then try again.':
    'Model sunucunuz kullanılamadı. Açık olduğunu ve modelin içinde bulunduğunu kontrol edin, sonra yeniden deneyin.',
  'Move the ticket to Done, if the plan is all you wanted.':
    'İstediğiniz yalnızca plansa görevi Bitti yapar.',
  'This run may change files already. Write to the agent instead.':
    'Bu çalıştırma zaten dosya değiştirebilir. Bunun yerine ajana yazın.',

  // Settings changed from the assistant's chat (core assistant/changes.ts, setting-list.ts)
  'Settings cannot be changed here.': 'Ayarlar buradan değiştirilemez.',
  'It named a page of Settings that does not exist.': "Ayarlar'da var olmayan bir sayfayı adlandırdı.",
  'It proposed too many changes at once.': 'Bir seferde çok fazla değişiklik önerdi.',
  'Ask for the change of settings once more, on its own.':
    'Ayar değişikliğini bir kez daha, tek başına isteyin.',
  'It is set that way already.': 'Zaten böyle ayarlı.',
  'It named a setting that cannot be changed from this chat.':
    'Bu sohbetten değiştirilemeyen bir ayarı adlandırdı.',
  'Say which project this is for.': 'Bunun hangi proje için olduğunu söyleyin.',
  'It named a value that this setting does not have.': 'Bu ayarda olmayan bir değeri adlandırdı.',
  'This agent cannot answer for the assistant.': 'Bu ajan asistan adına yanıt veremez.',
  'It named an MCP server that does not exist.': 'Var olmayan bir MCP sunucusunu adlandırdı.',
  'It named a skill that does not exist.': 'Var olmayan bir beceriyi adlandırdı.',
  'There is an account for {host} already. Change its token in Settings, under Git accounts.':
    "{host} için zaten bir hesap var. Token'ını Ayarlar'da, Git hesapları altında değiştirin.",
  'Emberline does not have this SDK.': "Emberline'da bu SDK yok.",
  'Emberline has no place for a key of this company.': "Emberline'da bu şirketin anahtarı için bir yer yok.",
  'Fill in every field first.': 'Önce her alanı doldurun.',
  'This persona does not exist any more.': 'Bu persona artık yok.',
  'It does not exist any more.': 'Artık yok.',
  'This address is not complete.': 'Bu adres eksik.',
  'Write a name with letters or digits.': 'Harf ya da rakam içeren bir ad yazın.',
  'There is an MCP server named {name} already.': '{name} adında bir MCP sunucusu zaten var.',
  '{agent} is not ready. Set it up in Settings, under Agents, or ask for another agent.':
    "{agent} hazır değil. Ayarlar'da, Ajanlar altında kurun ya da başka bir ajan isteyin.",
  'Choose at least one change.': 'En az bir değişiklik seçin.',
  'Starting ready tasks automatically is off for all projects. Turn it on there first.':
    'Hazır görevlerin otomatik başlaması tüm projelerde kapalı. Önce orada açın.',
  'Only you can let a project use other models again. Do it in the settings of the project.':
    'Bir projenin yeniden başka modeller kullanmasına yalnızca siz izin verebilirsiniz. Bunu projenin ayarlarından yapın.',
  'This project has no Git server yet. Connect a repository first.':
    'Bu projenin henüz Git sunucusu yok. Önce bir depo bağlayın.',
  'Say first where messages go: an ntfy topic, or a webhook such as Discord.':
    'Önce mesajların nereye gideceğini söyleyin: bir ntfy konusu ya da Discord gibi bir webhook.',
  'This project does not exist any more.': 'Bu proje artık yok.',
  'This group does not exist any more.': 'Bu grup artık yok.',
  'This project is being deleted.': 'Bu proje siliniyor.',
  'The folder of this project is not on the server. The project settings, under Repository, say how to get it back.':
    'Bu projenin klasörü sunucuda değil. Nasıl geri alınacağı proje ayarlarında, Depo başlığı altında yazıyor.',
  "The repository this task's folder belongs to is gone, so Git cannot read it. Its files are still in {cwd}. To go on, start the task again.":
    'Bu görevin klasörünün bağlı olduğu depo artık yok, bu yüzden Git onu okuyamıyor. Dosyaları hâlâ {cwd} içinde. Devam etmek için görevi yeniden başlatın.',
  'This project has no Git address, so there is nothing to clone it from.':
    'Bu projenin Git adresi yok, bu yüzden klonlanacak bir yer de yok.',
  'The repository has no branch "{branch}", so that one was never pushed. Try again to get its default branch instead.':
    'Depoda "{branch}" dalı yok, yani bu dal hiç push edilmemiş. Bunun yerine varsayılan dalı almak için yeniden deneyin.',
  'The disk of the server is full, so this could not be saved. Free some space, then try again.':
    'Sunucunun diski dolu, bu yüzden bu kaydedilemedi. Biraz yer açıp yeniden deneyin.',
  'Emberline found nothing in main that it can start': "Emberline main'de başlatabileceği bir şey bulamadı",
  'the app answers only on the server itself, so no other device can open it; it has to listen on 0.0.0.0':
    'uygulama yalnızca sunucunun kendisine yanıt veriyor, bu yüzden başka hiçbir cihaz onu açamaz; 0.0.0.0 üzerinde dinlemesi gerekiyor',
  'It proposed too many steps at once.': 'Bir kerede çok fazla adım önerdi.',
  'It named a schedule that does not exist.': 'Var olmayan bir zamanlama söyledi.',
  'A project is deleted from the chat about all projects, because its own chat goes with it.':
    'Bir proje, tüm projeler sohbetinden silinir, çünkü kendi sohbeti de onunla birlikte silinir.',
  'It proposed a schedule without its name, its time or what to do.':
    'Adı, zamanı ya da yapılacak işi eksik bir zamanlama önerdi.',
  'Another agent has worked on this task since this was proposed. Look at the task, then ask the assistant again.':
    'Bu önerildikten sonra görevde başka bir ajan çalıştı. Göreve bak, sonra asistana yeniden sor.',
  'Several projects have a task with this key, and it did not say which one.':
    'Birden fazla projede bu anahtarla bir görev var ve hangisi olduğunu söylemedi.',
  'No agent has worked on this task yet.': 'Bu görevde henüz hiçbir ajan çalışmadı.',
  'This merge was undone already.': 'Bu birleştirme zaten geri alındı.',
  'Later work changed the same places, so it cannot be undone by itself.':
    'Sonraki işler aynı yerleri değiştirdi, bu yüzden tek başına geri alınamıyor.',
  'The work of this task is not ready to merge. Open the task to see why.':
    'Bu görevin işi birleştirilmeye hazır değil. Nedenini görmek için görevi açın.',
  'Ask for the other steps once more, once this is done.': 'Bu bitince diğer adımları bir kez daha isteyin.',
  'The app runs already.': 'Uygulama zaten çalışıyor.',
  'An agent takes care of this already.': 'Bununla zaten bir ajan ilgileniyor.',
  'The app runs: {name}': 'Uygulama çalışıyor: {name}',
  'The app could not start: {name}': 'Uygulama başlatılamadı: {name}',
  'Its address is in the chat with the assistant.': 'Adresi asistanla sohbette.',
  'Open the chat to have it fixed.': 'Düzelttirmek için sohbeti açın.',
  'The files for Docker are not in main, so the app was not started.':
    "Docker dosyaları main'de değil, bu yüzden uygulama başlatılmadı.",
  'The files for Docker are gone or incomplete. An agent has to write them first.':
    'Docker dosyaları artık yok ya da eksik. Önce bir ajanın onları yazması gerekiyor.',
  'The agent has shown no progress for a long time and may be stuck. Look at its terminal, or stop it and start the task again.':
    'Ajan uzun süredir ilerleme göstermiyor, takılmış olabilir. Terminaline bakın ya da onu durdurup görevi yeniden başlatın.',
  'The agent waits for a program that never ends by itself: {names}. Emberline could not end it. If it stays, Emberline starts the agent again.':
    'Ajan, kendiliğinden hiç bitmeyen bir programı bekliyor: {names}. Emberline onu sonlandıramadı. Program kapanmazsa Emberline ajanı yeniden başlatır.',
  'The agent waited for a program that never ends by itself: {names}. Emberline ended the program, so the task goes on.':
    'Ajan kendiliğinden bitmeyen bir programı bekliyordu: {names}. Emberline programı kapattı, görev devam ediyor.',
  'The agent had handed in its result but did not stop by itself, so Emberline ended it.':
    'Ajan sonucunu teslim etmişti ama kendiliğinden durmadı, bu yüzden Emberline onu kapattı.',
  'The agent repeated the same steps again and again. Emberline starts it again by itself.':
    'Ajan aynı adımları tekrar tekrar yaptı. Emberline onu kendiliğinden yeniden başlatıyor.',
  'The agent got stuck. Emberline starts it again by itself.':
    'Ajan takıldı. Emberline onu kendiliğinden yeniden başlatıyor.',
  'The agent got stuck again after every new start, so Emberline stopped it. Its files are kept. Continue with another agent or model.':
    'Ajan her yeniden başlatmadan sonra yine takıldı, bu yüzden Emberline onu durdurdu. Dosyaları duruyor. Başka bir ajan ya da modelle devam edin.',
  'Could not start in {project}: {error}': '{project} projesinde başlayamadı: {error}',
  'An earlier step in this project failed, so this one was not tried.':
    'Bu projede önceki bir adım başarısız oldu, bu yüzden bu adım denenmedi.',
  'A project of this group uses only local models, and none is ready. Connect a server and test a model in Settings, under Local models.':
    "Bu gruptaki bir proje yalnızca yerel modelleri kullanıyor ve hazır olanı yok. Ayarlar'da, Yerel modeller altında bir sunucu bağlayıp bir model deneyin.",
  'A project of this group uses only local models. Ask for a new project in the chat about all projects.':
    'Bu gruptaki bir proje yalnızca yerel modelleri kullanıyor. Yeni projeyi tüm projeler sohbetinde isteyin.',
  'It named a project that does not exist.': 'Var olmayan bir projeyi adlandırdı.',
  'It did not say which projects belong in the group.': 'Gruba hangi projelerin gireceğini söylemedi.',
  'It did not say how the new projects talk to each other.':
    'Yeni projelerin birbiriyle nasıl konuşacağını söylemedi.',
  'Every new project starts with a task of its own.': 'Her yeni proje kendi göreviyle başlar.',
  'Two new projects cannot have the same name.': 'İki yeni proje aynı adı taşıyamaz.',
  'At most {n} new projects can be made at once.': 'Tek seferde en çok {n} yeni proje açılabilir.',
  'These projects are in this group already.': 'Bu projeler zaten bu grupta.',
  'It did not say which projects leave the group.': 'Gruptan hangi projelerin çıkacağını söylemedi.',
  'It named a project that is not in this group.': 'Bu grupta olmayan bir projeyi adlandırdı.',
  'This group has no projects yet. Add some on its page first.':
    'Bu grupta henüz proje yok. Önce grubun sayfasından ekleyin.',
  'Left out: {list}. {reason}': 'Dışarıda kalanlar: {list}. {reason}',
  'No Git server is connected there.': 'Orada bağlı bir Git sunucusu yok.',
  'No project of this group is connected to a Git server.':
    'Bu gruptaki hiçbir proje bir Git sunucusuna bağlı değil.',
  'No server to deploy to yet.': 'Henüz yayınlanacak bir sunucu yok.',
  'Name each project that should be deleted.': 'Silinecek her projeyi adıyla söyleyin.',
  'A chat is about a project or a group, not both.':
    'Bir sohbet bir proje ya da bir grup hakkındadır, ikisi birden değil.',
  'This analysis does not exist any more.': 'Bu analiz artık yok.',
  'This project is being looked over already.': 'Bu projeye zaten bakılıyor.',
  'This agent cannot read the project now. Choose another one.':
    'Bu ajan şu anda projeyi okuyamıyor. Başka bir ajan seçin.',
  'No agent is ready to read the project. Set one up in Settings, under Agents.':
    "Projeyi okumaya hazır bir ajan yok. Ayarlar'da, Ajanlar altında bir tane kurun.",
  'There is a newer analysis of this project.': 'Bu projenin daha yeni bir analizi var.',
  'It proposed an analysis of something that Emberline does not look for.':
    "Emberline'ın bakmadığı bir şeyin analizini önerdi.",
  'The scan was stopped.': 'Tarama durduruldu.',
  'The analysis was stopped.': 'Analiz durduruldu.',
  'The analysis of {project} did not work': '{project} analizi olmadı',
  'The analysis of {project} could not start by itself': '{project} analizi kendiliğinden başlayamadı',
  'It found nothing new.': 'Yeni bir şey bulmadı.',
  'It found 1 new thing.': 'Yeni 1 şey buldu.',
  'Password for previews': 'Önizlemeler için parola',
  Open: 'Aç',
  Preview: 'Önizleme',
  'This password is not right.': 'Bu parola doğru değil.',
  'Too many tries at once. Wait a moment and try again.':
    'Aynı anda çok fazla deneme yapıldı. Biraz bekleyip yeniden deneyin.',
  'This preview asks for the password. Open it in a tab of its own.':
    'Bu önizleme parola istiyor. Onu ayrı bir sekmede açın.',
  'No preview runs here.': 'Burada çalışan bir önizleme yok.',
  'The runner does not ask for the password for previews yet, so no preview starts. Try again in a moment, and update the runner if this stays.':
    "Runner henüz önizlemelerin parolasını sormuyor, bu yüzden hiçbir önizleme başlamaz. Biraz sonra yeniden deneyin; böyle kalırsa runner'ı güncelleyin.",
  'This is saved, but not every preview could be stopped, and one that still runs has no password. Stop it on the Docker page.':
    'Bu kaydedildi, ama bütün önizlemeler durdurulamadı ve hâlâ çalışan bir önizlemenin parolası yok. Onu Docker sayfasında durdurun.',
  'The preview ports are too high for a password. Choose a range below 55536.':
    "Önizleme portları parola için fazla yüksek. 55536'nın altında bir aralık seçin.",
  'It found {n} new things.': 'Yeni {n} şey buldu.',
  'An analysis can start by itself once an hour at most.':
    'Bir analiz kendiliğinden en fazla saatte bir başlayabilir.',
  'The analysis of {project} is finished': '{project} analizi bitti',
  'Open it to see why, and try it again.': 'Nedenini görmek ve yeniden denemek için açın.',
  'One thing is urgent.': '1 acil konu var.',
  '{n} things are urgent.': '{n} acil konu var.',
  'Nothing is urgent.': 'Acil bir şey yok.',
  'No problem was found.': 'Sorun bulunmadı.',
  'An agent starts on 1 finding.': 'Bir ajan 1 bulguyu düzeltmeye başlıyor.',
  'Agents start on {n} findings.': 'Ajanlar {n} bulguyu düzeltmeye başlıyor.',
  'No agent could start on it. Open the report to try again.':
    'Hiçbir ajan başlayamadı. Yeniden denemek için raporu açın.',
  'It does not look like a real password or key.': 'Gerçek bir parola ya da anahtar gibi görünmüyor.',
  'This finding does not exist any more.': 'Bu bulgu artık yok.',
  'Everyone can read the issues of this repository, so this would tell strangers of a security hole.':
    "Bu deponun issue'larını herkes okuyabilir, yani bu bir güvenlik açığını yabancılara söylemek olur.",
  'No agent could do it: {list}': 'Hiçbir ajan yapamadı: {list}',
  '{model} answered without reading the project': '{model} projeyi okumadan yanıt verdi',
  '{agent} wanted to use a tool that is refused here ({tool}) and gave no answer':
    '{agent} burada izin verilmeyen bir araç kullanmak istedi ({tool}) ve yanıt vermedi',
  'The scan took too long.': 'Tarama çok uzun sürdü.',
  'The scan found more than can be shown.': 'Tarama gösterilebilecekten fazlasını buldu.',
  'The list of known vulnerabilities could not be downloaded: {reason}':
    'Bilinen açıkların listesi indirilemedi: {reason}',
  'The scan failed: {reason}': 'Tarama başarısız oldu: {reason}',
  'no reason given': 'neden belirtilmedi',
  '{name} could not be installed: {reason}': '{name} kurulamadı: {reason}',
  'it took too long': 'çok uzun sürdü',
  'GitHub gave no version': 'GitHub bir sürüm vermedi',
  'no such scanner is installed': 'böyle bir tarayıcı kurulu değil',
  '{provider} gave no issue back': '{provider} bir issue döndürmedi',
  'The package {name} {version} has a known vulnerability.':
    '{name} {version} paketinin bilinen bir açığı var.',
  'The package {name} {version} has {n} known vulnerabilities.':
    '{name} {version} paketinin bilinen {n} açığı var.',
  'There is no fixed version yet. See whether the project can do without this package.':
    'Henüz düzeltilmiş bir sürümü yok. Projenin bu paket olmadan yapıp yapamayacağına bakın.',
  'Update {name} to {version} or later. That fixes some of them; for the others there is no fixed version yet.':
    '{name} paketini {version} ya da daha yeni bir sürüme geçirin. Bu, açıkların bir kısmını kapatır; diğerleri için henüz düzeltilmiş sürüm yok.',
  'Update {name} to {version} or later.': '{name} paketini {version} ya da daha yeni bir sürüme geçirin.',
  'What is known about it: {title}': 'Hakkında bilinen: {title}',
  'The most serious one: {title}': 'En ciddisi: {title}',
  'Attackers know about it too, and look for programs that still use this version.':
    'Saldırganlar da bunu biliyor ve hâlâ bu sürümü kullanan programları arıyor.',
  'A key is in the code: {kind}.': 'Kodun içinde bir anahtar duruyor: {kind}.',
  'Something that looks like a key or a password is in the code.':
    'Kodun içinde anahtara ya da parolaya benzeyen bir şey duruyor.',
  'A key is in the history of the code: {kind}.': 'Kodun geçmişinde bir anahtar duruyor: {kind}.',
  'Something that looks like a key or a password is in the history of the code.':
    'Kodun geçmişinde anahtara ya da parolaya benzeyen bir şey duruyor.',
  'If it is real, turn it off where it comes from, make a new one, and keep that one out of the code.':
    'Gerçekse, alındığı yerde kapatın, yenisini oluşturun ve onu kodun dışında tutun.',
  'Everyone who can read the code can use it.': 'Kodu okuyabilen herkes onu kullanabilir.',
  'It is gone from the files, but everyone with a copy of the project still finds it in an earlier commit.':
    "Dosyalardan silinmiş, ama projenin kopyasına sahip herkes onu eski bir commit'te bulabilir.",
  'Semgrep says: {text}': "Semgrep'in açıklaması: {text}",
  'Semgrep found it with its rule {rule}.': 'Semgrep bunu {rule} kuralıyla buldu.',
  'What someone types in can become part of a database query.':
    'Birinin yazdığı metin veritabanı sorgusunun parçası olabilir.',
  'Hand values to the query as parameters instead of putting them into its text.':
    'Değerleri sorgu metnine yazmak yerine parametre olarak verin.',
  'What someone types in can run as code in the browser of another person.':
    'Birinin yazdığı metin başka birinin tarayıcısında kod olarak çalışabilir.',
  "Let the framework put the text on the page, or escape it before it goes into the page's HTML.":
    "Metni sayfaya framework'ün koymasını sağlayın ya da sayfanın HTML'ine girmeden önce zararsız hale getirin.",
  'What someone types in can become part of a command on the server.':
    'Birinin yazdığı metin sunucuda çalışan bir komutun parçası olabilir.',
  'Start the program with a list of arguments instead of one line for the shell.':
    'Programı tek satırlık kabuk komutu yerine argüman listesiyle başlatın.',
  'Text can run as code of the program.': 'Bir metin programın kodu olarak çalışabilir.',
  'Do without running text as code, or allow only values you have written down.':
    'Metni kod olarak çalıştırmaktan vazgeçin ya da yalnızca önceden belirlediğiniz değerlere izin verin.',
  'A made-up file name can lead out of the folder it is meant for.':
    'Uydurulmuş bir dosya adı, ait olduğu klasörün dışına çıkabilir.',
  'Check that the finished path is still inside the folder before the file is opened.':
    'Dosya açılmadan önce oluşan yolun hâlâ klasörün içinde olduğunu kontrol edin.',
  'Someone can make the server open an address of their choice.':
    'Biri sunucuya istediği adresi açtırabilir.',
  'Allow only addresses you have written down.': 'Yalnızca önceden belirlediğiniz adreslere izin verin.',
  'Another website may act in the name of a person who is signed in.':
    'Başka bir site, oturumu açık olan birinin adına işlem yapabilir.',
  'Check a CSRF token, or allow requests from your own site only.':
    "CSRF token'ı kontrol edin ya da yalnızca kendi sitenizden gelen isteklere izin verin.",
  'A link to your site can send people on to any other site.':
    'Sitenize giden bir bağlantı insanları başka herhangi bir siteye yönlendirebilir.',
  'Send people on only to addresses you have written down.':
    'İnsanları yalnızca önceden belirlediğiniz adreslere yönlendirin.',
  'Data from outside is turned into objects in a way that can run code.':
    'Dışarıdan gelen veri, kod çalıştırabilecek bir yolla nesneye çevriliyor.',
  'Use a format that holds only data, such as JSON.': 'JSON gibi yalnızca veri taşıyan bir biçim kullanın.',
  'A made-up XML file can read files of the server.':
    'Uydurulmuş bir XML dosyası sunucunun dosyalarını okuyabilir.',
  'Turn off external entities in the XML reader.':
    'XML okuyucusunda dış varlıkları (external entities) kapatın.',
  'A secure connection does not check who is at the other end.':
    'Güvenli bir bağlantı, karşı tarafta kimin olduğunu kontrol etmiyor.',
  'Leave the check of certificates on.': 'Sertifika kontrolünü açık bırakın.',
  'Data goes over a connection that others can read along.':
    'Veri, başkalarının da okuyabileceği bir bağlantıdan gidiyor.',
  'Use an encrypted connection, such as https.': 'https gibi şifreli bir bağlantı kullanın.',
  'It protects data with a method that can be broken today.':
    'Veriyi bugün kırılabilen bir yöntemle koruyor.',
  'Use a current method; for passwords one made for them, such as argon2 or bcrypt.':
    'Güncel bir yöntem kullanın; parolalar için argon2 ya da bcrypt gibi onlara özel olanı.',
  'A random value here can be guessed.': 'Buradaki rastgele değer tahmin edilebilir.',
  "Take it from the language's secure random numbers.":
    'Değeri dilin güvenli rastgele sayı üretecinden alın.',
  'A cookie or a sign-in is less protected than it could be.':
    'Bir çerez ya da oturum, olabileceğinden daha az korunuyor.',
  'Set the cookie to secure, http only and same site.':
    'Çerezi secure, httpOnly ve sameSite olarak ayarlayın.',
  'A password or key is in the code.': 'Kodun içinde bir parola ya da anahtar duruyor.',
  'Read it from a setting of the server, and make a new one.':
    'Onu sunucunun bir ayarından okuyun ve yenisini oluşturun.',
  'A made-up input can keep the program busy until it no longer answers.':
    'Uydurulmuş bir girdi programı yanıt veremeyecek kadar meşgul edebilir.',
  'Limit how long the input may be, or use a simpler pattern.':
    'Girdinin uzunluğunu sınırlayın ya da daha basit bir kalıp kullanın.',
  'Something has more rights than it needs.': 'Bir şeyin gerekenden fazla yetkisi var.',
  'Give it only the rights it needs.': 'Ona yalnızca gereken yetkileri verin.',
  'It may show details that are meant for you only.':
    'Yalnızca size ait olması gereken ayrıntıları gösterebilir.',
  'Show people a plain message, and turn off what is only meant for development.':
    'İnsanlara sade bir mesaj gösterin ve yalnızca geliştirme için olanı kapatın.',
  'It loads code from elsewhere without checking that it is the right one.':
    'Başka bir yerden kod yüklüyor ve doğru kod olduğunu kontrol etmiyor.',
  'Name the exact version, or its checksum.': 'Tam sürümü ya da sağlama toplamını (checksum) belirtin.',
  'This part of the code often leads to a security hole.':
    'Kodun bu tür bölümleri sık sık güvenlik açığına yol açar.',
  'See whether something from outside can get here, and check it first.':
    'Dışarıdan gelen bir şeyin buraya ulaşıp ulaşmadığına bakın ve önce onu kontrol edin.',
  'monthly cost limit reached': 'aylık maliyet sınırına ulaşıldı',
  'Monthly cost limit reached': 'Aylık maliyet sınırına ulaşıldı',
  'The monthly cost limit is near': 'Aylık maliyet sınırına yaklaşıldı',
  "This month's work on API keys cost about {cost}, and your limit is {limit}. That work waits until next month, or until you raise the limit. Everything else goes on.":
    'Bu ay API anahtarıyla yapılan işler yaklaşık {cost} tuttu, sınırınız {limit}. Bu işler gelecek aya ya da siz sınırı yükseltene kadar bekler. Diğer her şey devam eder.',
  "This month's work on API keys cost about {cost} so far, and your limit is {limit}.":
    'Bu ay API anahtarıyla yapılan işler şimdiye kadar yaklaşık {cost} tuttu, sınırınız {limit}.',
  "This month's work of {project} on API keys cost about {cost}, and your limit is {limit}. That work waits until next month, or until you raise the limit. Everything else goes on.":
    'Bu ay {project} projesinde API anahtarıyla yapılan işler yaklaşık {cost} tuttu, sınırınız {limit}. Bu işler gelecek aya ya da siz sınırı yükseltene kadar bekler. Diğer her şey devam eder.',
  "This month's work of {project} on API keys cost about {cost} so far, and your limit is {limit}.":
    'Bu ay {project} projesinde API anahtarıyla yapılan işler şimdiye kadar yaklaşık {cost} tuttu, sınırınız {limit}.',
  'The monthly cost limit of this project is reached, so nothing in it works on an API key now. Raise the limit in the project settings, under Usage, or continue with another agent.':
    'Bu projenin aylık maliyet sınırına ulaşıldı, bu yüzden projede şu an API anahtarıyla hiçbir şey çalışmıyor. Sınırı proje ayarlarında, Kullanım altında yükseltin ya da başka bir ajanla devam edin.',
  'The monthly cost limit is reached, so nothing works on an API key now. Raise the limit in Settings, under Usage limits, or continue with another agent.':
    "Aylık maliyet sınırına ulaşıldı, bu yüzden şu an API anahtarıyla hiçbir şey çalışmıyor. Sınırı Ayarlar'da, Kullanım limitleri altında yükseltin ya da başka bir ajanla devam edin.",
  '{key} may hold work that is not in the project yet.':
    '{key} görevinde henüz projeye eklenmemiş iş olabilir.',
  'An agent is still working on {key}. Stop it first.':
    '{key} üzerinde hâlâ bir ajan çalışıyor. Önce onu durdurun.',
  "origin's {branch} has commits that are not here. Pull them in, then push again.":
    "origin'deki {branch} dalında burada olmayan commit'ler var. Önce onları çekin, sonra yeniden gönderin.",
  '{local} has no commits here.': '{local} dalında burada hiç commit yok.',
  'the time to choose the admin password is over: restart Emberline and open this page within an hour, or set EMBERLINE_INITIAL_PASSWORD':
    "yönetici parolasını belirleme süresi doldu: Emberline'ı yeniden başlatıp bu sayfayı bir saat içinde açın ya da EMBERLINE_INITIAL_PASSWORD ayarlayın",
  'This server cannot keep the agents of different projects apart, so Emberline starts none and runs no command in the runner until you allow it. The message at the top of the page says why, and has the button.':
    'Bu sunucu farklı projelerin ajanlarını birbirinden ayıramıyor. Bu yüzden siz izin verene kadar Emberline hiçbirini başlatmaz ve çalıştırıcıda komut çalıştırmaz. Sayfanın üstündeki mesaj nedenini söyler, düğme de oradadır.',
  'The key of your stored secrets is in a volume of its own now':
    'Saklanan gizli bilgilerinizin anahtarı artık kendi biriminde',
  'A copy of the data folder no longer holds the key, so it does not give your tokens and passwords away. Nor can it open them: keep a copy of the key somewhere else. You can download it here.':
    'Veri klasörünün bir kopyasında artık anahtar yok; bu yüzden kopya, token ve parolalarınızı ele vermez. Ama onları açamaz da: anahtarın bir kopyasını başka bir yerde saklayın. Buradan indirebilirsiniz.',
  'Azure DevOps keeps work items instead of issues; Emberline cannot create them':
    'Azure DevOps issue yerine iş öğesi kullanır; Emberline bunları oluşturamaz',
  'Not deployed by itself: {name}': 'Kendiliğinden yayınlanmadı: {name}',
  'The newest version did not go to {place}: Git holds only a reference to some of its files.':
    'En yeni sürüm {place} için yayınlanmadı: Git bazı dosyalarının yalnızca bir kaydını tutuyor.',
  'The newest version did not go to {place}: its build or tests did not pass.':
    'En yeni sürüm {place} için yayınlanmadı: derlemesi ya da testleri geçmedi.',
  'The two versions cannot be compared: one of them is not in the project any more.':
    'İki sürüm karşılaştırılamıyor: biri artık projede değil.',
};

export default tr;
