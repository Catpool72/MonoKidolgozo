# Guided Processing – Mono, OSC, LRGB, Multichannel

**[Magyar](#magyar) | [English](#english)**

## Magyar

![Az élesítés lépése: három változat egymás mellett, a javasolt megjelölve](images/screenshot-hu.png)

*A mono script élesítési lépése: Sh2-114, H-alfa*

PixInsight scriptek, amelyek lépésről lépésre végigvezetnek egy kép kidolgozásán:

- **Guided Mono Processing**: mono képekhez (H-alfa, OIII, SII, luminancia vagy más szűrő)
- **Guided OSC Processing**: színes kamera (OSC) képeihez, szélessávú vagy kétsávos szűrővel
- **Guided LRGB Processing** (új): L, R, G és B szűrős mono képekhez
- **Guided Multichannel Processing**: több keskenysávú szűrő képeihez: H-alfa + SII + OIII, H-alfa + OIII vagy H-alfa + SII, ha van, RGB csillagokkal
- **Guided Star Recombination**: kis kiegészítő, amely egy csillagtalan kész képre teszi vissza az RGB csillagokat
- **[FITS Keywords To Text](#fits-kulcsszavak-kiírása-szövegfájlba)** (új): önálló segédprogram, amely FITS és XISF képek kulcsszavait írja ki szövegfájlba
- **[Astro Image Check](#nyers-és-kész-képek-kiértékelése)** (új): önálló segédprogram, amely megméri a nyers mastert vagy a kész képet, és elmondja, mi van rendben, mire kell figyelni, és mit lehet tenni

Minden lépésnél 2–5 változatot mutat egymás mellett, megjelöli, melyiket javasolja, és leírja, miért. Te választasz, a script megy tovább.

> **Tesztváltozat.** Valódi képen a mono scriptet eddig két H-alfa felvételen (Sh2-114 és NGC 7822; 254/1200 Newton, ASI1600MM), az OSC scriptet kilenc felvételen, köztük az IC 1795-ön, az IC 2169-en, az M42-n, az M45-ön, az NGC 2264-en, az NGC 6946-on, az NGC 6960-on és az NGC 7023-on, a többcsatornás scriptet nyolc célponton (Sh2-171, Sh2-114, Sh2-155, IC 1396A, IC 1805, Sh2-173, NGC 6888 és NGC 7822) próbáltuk. Az LRGB script valódi képen eddig két célponton, az M101 galaxison és az M13 gömbhalmazon futott. A megállás és folytatás az LRGB scriptben valódi képen még nincs kipróbálva. Az eredeti képhez a scriptek nem nyúlnak.

### Ami kell hozzá

- PixInsight 1.9.4 vagy újabb
- BlurXTerminator, NoiseXTerminator és StarXTerminator
- egy lineáris (még nem nyújtott) master: mono, illetve az OSC scripthez debayerezett színes
- a többcsatornás scripthez legalább két lineáris, egymásra regisztrált, azonos méretű mono master: H-alfa, és mellé SII vagy OIII
- az LRGB scripthez egymásra regisztrált, azonos méretű R, G és B master, vagy egy összerakott lineáris RGB kép; az L nem kötelező
- az OSC és az LRGB script SPCC-kalibrációjához asztrometriai megoldás a képen (ImageSolver) és telepített Gaia DR3/SP adatbázis. Ezek nélkül egyszerűbb színkalibrációval fut.

### Telepítés PixInsightból (ajánlott)

1. Nyisd meg a **Resources > Updates > Manage Repositories** ablakot.
2. Kattints az **Add** gombra, és add meg ezt a címet, a végén a perjellel együtt:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. **OK**, majd **Resources > Updates > Check for Updates**.
4. Fogadd el a frissítést, és indítsd újra a PixInsightot.
5. A scriptek itt lesznek: **Script > Utilities > Guided Processing**. A FITS Keywords To Text és az Astro Image Check közvetlenül a **Script > Utilities** alá kerül.

A tároló nincs aláírva, ezért a PixInsight letöltés előtt figyelmeztet. Ez várható. Az új változatokat később ugyanígy, a Check for Updates kínálja fel.

### Használat telepítés nélkül

Töltsd le a kívánt fájlt (Download raw file): [GuidedMonoProcessing.js](GuidedMonoProcessing.js), [GuidedOSCProcessing.js](GuidedOSCProcessing.js), [GuidedLRGBProcessing.js](GuidedLRGBProcessing.js), [GuidedMultichannelProcessing.js](GuidedMultichannelProcessing.js), [GuidedStarRecombination.js](GuidedStarRecombination.js), [FITSKeywordsToText.js](FITSKeywordsToText.js) vagy [AstroImageCheck.js](AstroImageCheck.js), majd indítsd a **Script > Execute Script File** ponttal.

### Használat

Nyisd meg a lineáris mastert, legyen az az aktív kép, és indítsd el a scriptet. A többcsatornás és az LRGB script az elején megkérdezi, melyik kép melyik szűrővel készült. A nyelvet az ablak jobb felső sarkában válthatod (**HU / EN**), a script megjegyzi a választásodat. A végén mentsd el a kész képet, mert a script nem menti.

### A mono script lépései

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Szélek levágása | Crop |
| 2 | Élesítés | BlurXTerminator |
| 3 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 4 | Köd élesítése (csak ha a 2. lépésben a „Csak csillagjavítás” volt a választás) | BlurXTerminator |
| 5 | Háttér kiegyenlítése | GradientCorrection vagy DynamicBackgroundExtraction |
| 6 | Zajszűrés | NoiseXTerminator |
| 7 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 8 | Fényes részek visszahúzása | CurvesTransformation vagy HDRMultiscaleTransform |
| 9 | Porfelhők kiemelése | CurvesTransformation |
| 10 | Helyi kontraszt | LocalHistogramEqualization |
| 11 | Végső kontraszt | CurvesTransformation |
| 12 | Utolsó zajszűrés | NoiseXTerminator |
| 13 | Csillagok visszatétele | HistogramTransformation, PixelMath |

### Az OSC script lépései

![IC 1795, a Halfej-köd, a Guided OSC Processing scripttel kidolgozva](images/ic1795-osc.jpg)

*IC 1795 (Halfej-köd), OSC, kétsávos kalibrációval*

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Színkalibráció | SpectrophotometricColorCalibration vagy ColorCalibration |
| 2 | Zöld elszíneződés | SCNR |
| 3 | Szélek levágása | Crop |
| 4 | Élesítés | BlurXTerminator |
| 5 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 6 | Köd élesítése (csak ha a 4. lépésben a „Csak csillagjavítás” volt a választás) | BlurXTerminator |
| 7 | Háttér kiegyenlítése | GradientCorrection vagy DynamicBackgroundExtraction, PixelMath |
| 8 | Zajszűrés | NoiseXTerminator |
| 9 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 10 | Fényes részek visszahúzása | CurvesTransformation vagy HDRMultiscaleTransform |
| 11 | Porfelhők kiemelése | CurvesTransformation |
| 12 | Helyi kontraszt | LocalHistogramEqualization |
| 13 | Végső kontraszt | CurvesTransformation |
| 14 | Elszíneződés | Convolution, SCNR, Invert, PixelMath |
| 15 | Telítettség | CurvesTransformation |
| 16 | Háttér színe maszkkal | Convolution, CurvesTransformation, PixelMath |
| 17 | Utolsó zajszűrés | NoiseXTerminator |
| 18 | Csillagok visszatétele | HistogramTransformation, SCNR, PixelMath |
| 19 | Csillagok színe | SCNR, CurvesTransformation, PixelMath |

**Színkalibráció:** az SPCC szélessávú és kétsávos (H-alfa + OIII) módban is lefut, és a script megméri, melyik illik jobban a csillagokhoz. Fényszennyezés-szűrővel (CLS, IDAS) készült képhez a szélessávú való, még ha a kétsávos szórása kisebb is; ha a szélessávú illesztés is jó, a script azt ajánlja. Ha a kép asztrometriai megoldása hibás, az SPCC eredményét elveti, és az ImageSolver újrafuttatását kéri. A szélessávú mód Sony színes szenzorral számol; más szenzorhoz a fájl elején a `spccSzurok` sort kell átírni.

**A célpont megadása:** az indító ablakban megadhatod, mi van a képen: galaxis vagy más kis célpont, csillaghalmaz, köd sötét háttérrel, vagy a képet kitöltő köd. Ettől függ, mit tekint a script háttérnek, és melyik változatot ajánlja. Ha nem adod meg, a mérésekből dönti el.

**Háttérpontok:** a 7. lépés előtt a script zöld négyzetekkel megmutatja, hol lát valódi hátteret. Ha egy négyzet ködön vagy galaxison van, kattints rá, és eltűnik; üres, sötét helyre kattintva új pontot tehetsz le. A sarkokban és a szélek mentén is legyen pont. Galaxisnál és halmaznál a script sűrűbben rakja a pontokat, a galaxis körül viszont széles sávot kihagy; ide te se tegyél pontot, mert a DBE a halvány külső karokat is elvihetné. A célpont ebben az ablakban is megváltoztatható. A nyújtás is ezekből a pontokból számolja a semleges hátteret. A pontok bekerülnek a választások listájába, így a kidolgozás megismételhető.

**Háttér:** a változatlan mellett hét változat közül választhatsz. Öt a GradientCorrectiont használja: egyenletes lejtés, ívelt átmenet (ha a sarkok világosabbak a kép közepénél), teljes, ívelt két lépésben, és ívelt erős sarkokkal. Az utóbbi kettő jobban kiegyenlít, de halvány ködöt is elvihet. Kettő DBE-t futtat a háttérpontokkal: a „DBE a pontokkal” a fényességet és a színt is kiegyenlíti, a „DBE, színtartó” csak a fényességet. A DBE a ködöt jobban kíméli, mert csak a pontokhoz igazodik; legalább 8 pont kell hozzá. Az ajánlás külön ellenőrző pontokon mér, amelyeket a DBE nem használ. Egyenetlen háttérnél a script a nyújtásban és a porfelhők kiemelésében is óvatosabbat javasol.

**Színek:** az „Elszíneződés” lépés a nyújtás után előjött zöldes és lilás árnyalatot veszi ki, a telítés előtt. A gyenge lilát és zöldet is észreveszi, amelyet a telítés erősítene fel. A „Lila a halvány részekről” egy fényességmaszkkal megvédi a fényes, rózsaszín részeket, például a galaxisok hidrogénes csomóit; ahol nincs ilyen, ott a script az egész képről való kivételt ajánlja, hogy az árnyalat egységes maradjon. A „Zöld, és halvány lila” ezt a zöld kivételével együtt végzi el. A „Zöld, és valódi lila” csak ott vesz ki lilát, ahol a vörös és a kék is erősebb a zöldnél, ezért a vörös köd színe megmarad; szélessávú képen, színes köd és lilás vagy zöldes háttér esetén a script ezt ajánlja. Más vörös vagy kékeszöld ködnél a változatlant, mert a köd színe is elveszne. A script azt is méri, mennyire foltos a háttér színe a fényességéhez képest, és ha a porfelhők kiemelése vagy az erősebb telítés foltossá tenné, óvatosabb változatot ajánl. A „Csillagok színe” a nyújtástól kifehéredett csillagoknak ad élénkebb színt, és közben kiveszi belőlük a lila színhibát; a köd nem változik.

**Semleges háttér:** a nyújtás a kép sötét részeihez igazítja a három csatornát, nem a teljes kép közepes fényességéhez. Így akkor sem lesz színes a háttér, ha egy kék vagy vörös köd a kép nagy részét kitölti. Ha pontosabban szeretnéd, a zajszűrés előtt megállhatsz, és egy ködmentes preview-val magad is lefuttathatod a BackgroundNeutralizationt.

**Háttér színe maszkkal:** egy maszk védi a célpontot, és csak a háttér színessége csökken. A leválasztott csillagokat nem érinti. Háromféle maszk közül választhatsz: Ha induláskor azt adod meg, hogy a köd vagy a por kitölti a képet, a script nem szürkíti ki a halvány részeket háttérként: ezt a mérésnél is előbbre veszi.
- **Enyhe, Közepes, Erős:** a maszk a kép fényességéből készül. Sötét hátterű képhez való, például galaxishoz.
- **Gyenge színek, enyhe és erős:** a maszk a színesség alapján dönt, és csak ott veszi vissza a színt, ahol az gyenge. Képet kitöltő, poros ködnél is használható. A halvány por színéből is elvesz valamennyit, az erős változatnál pedig a háttér élénkebb foltjai kitűnhetnek a szürke környezetből, ezért a script az enyhét ajánlja.
- **Erős, magasabb küszöb:** szintén a fényesség alapján dönt, de a háttérnél kicsit világosabb színfoltokat is eléri. Kis célponthoz, például galaxishoz való. A célpont leghalványabb széle is szürkébb lesz tőle.

Ha a háttér nem foltos, vagy egyik maszk sem segítene, a script a változatlant ajánlja.

### Az LRGB script lépései

A részletet az L adja (nélküle az R, a G és a B átlaga), a színt a kalibrált és együtt nyújtott R, G és B. A csillagok az RGB képből, a saját színükkel kerülnek vissza.

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Színkalibráció | SpectrophotometricColorCalibration vagy ColorCalibration |
| 2 | Szélek levágása | Crop |
| 3 | Élesítés | BlurXTerminator |
| 4 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 5 | Köd élesítése (csak ha a 3. lépésben a „Csak csillagjavítás” volt a választás) | BlurXTerminator |
| 6 | Háttér: L | GradientCorrection vagy DynamicBackgroundExtraction |
| 7 | Háttér: szín | GradientCorrection vagy DynamicBackgroundExtraction |
| 8 | Zajszűrés | NoiseXTerminator |
| 9 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 10 | Fényes részek visszahúzása | CurvesTransformation vagy HDRMultiscaleTransform |
| 11 | Helyi kontraszt | LocalHistogramEqualization |
| 12 | Végső kontraszt | CurvesTransformation |
| 13 | Porfelhők | CurvesTransformation |
| 14 | Színátmenet kiegyenlítése | GradientCorrection |
| 15 | Zöld elszíneződés | SCNR |
| 16 | Por és háttér színe | ColorSaturation vagy CurvesTransformation |
| 17 | Színek elmosása | Convolution |
| 18 | Egyesítés és telítettség | LRGBCombination, CurvesTransformation |
| 19 | Lila elszíneződés | Convolution, Invert, SCNR, PixelMath |
| 20 | Háttér színe maszkkal | Convolution, CurvesTransformation, PixelMath |
| 21 | Utolsó zajszűrés | NoiseXTerminator |
| 22 | Csillagok visszatétele | HistogramTransformation, SCNR, PixelMath |
| 23 | Csillagok színe | Invert, SCNR, CurvesTransformation, PixelMath |

**Szűrők:** az SPCC a kezdőablakban kiválasztott szűrőkészlet görbéivel számol, ezek a PixInsight saját szűrő-adatbázisából jönnek. A script az utolsó választást megjegyzi. A kamera érzékenységét az „Ideal QE curve” görbével veszi figyelembe; ez a fájl elején, a `qe` sorban írható át. Az SPCC-hez legalább az egyik képen legyen asztrometriai megoldás.

**Semleges háttér:** a nyújtás a kép sötét részeihez igazítja a három csatornát, nem a teljes kép közepes fényességéhez. Így akkor sem lesz színes a háttér, ha egy kék vagy vörös köd a kép nagy részét kitölti.

**Lila elszíneződés:** ahol a zöld csatorna gyengébb (például flathiba miatt), ott a halvány részeken lilás derengés maradhat. A „Csak a halvány részekről” ezt kiveszi, a galaxisok fényes, rózsaszín hidrogénes csomóit pedig egy fényességmaszkkal megvédi. Halvány rózsaszín ködnél hagyd ki ezt a lépést, mert ott ez a szín valódi lehet.

**Háttér színe maszkkal:** a script a részletkép fényességéből maszkot készít, amely a galaxist vagy a ködöt védi, és csak a háttér színességét csökkenti. Így eltűnnek a háttér színfoltjai, a célpont színe pedig megmarad. A leválasztott csillagokat nem érinti. Ha a célpont kitölti a képet, a script a változatlant ajánlja; ha valódi, halvány por van körülötte, válassz enyhébbet. Ha induláskor azt adod meg, hogy a köd vagy a por kitölti a képet, a script nem szürkíti ki a halvány részeket háttérként: ezt a mérésnél is előbbre veszi.

**Csillagok színe:** az erősítés előtt a script kiveszi a csillagokból a lila színhibát. Galaxisnál nézd meg a rózsaszín hidrogénes csomókat is: ha a StarXTerminator csillagnak vette őket, kifehéredhetnek. A „Változatlan” megtartja a színüket.

### A többcsatornás script lépései

![Sh2-171, a Teddy Bear-köd, SHO palettával](images/sh2-171-sho.jpg)

*Sh2-171 (Teddy Bear-köd), H-alfa + SII + OIII, SHO paletta*

![Sh2-114 H-alfa és SII képből, RGB csillagokkal](images/sh2-114-ha-sii.jpg)

*Sh2-114, H-alfa + SII, vörös köd paletta, RGB csillagok*

![IC 1396A, az Elefántormány-köd, SHO palettával](images/ic1396a-sho.jpg)

*IC 1396A (Elefántormány-köd), H-alfa + SII + OIII, SHO paletta*

![NGC 7822 SHO palettával](images/ngc7822-sho.jpg)

*NGC 7822, H-alfa + SII + OIII, SHO paletta*

A részletet egy éles mono kép adja (többnyire a H-alfa), a színt a kissé elmosott csatornák, a csillagok pedig a végén, külön kerülnek vissza.

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Szélek levágása | Crop |
| 2 | Élesítés | BlurXTerminator |
| 3 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 4 | Köd élesítése (csak ha a 2. lépésben a „Csak csillagjavítás” volt a választás) | BlurXTerminator |
| 5–7 | Háttér csatornánként | GradientCorrection vagy DynamicBackgroundExtraction |
| 8 | Zajszűrés | NoiseXTerminator |
| 9 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 10 | Részletkép | PixelMath |
| 11 | Fényes részek visszahúzása | CurvesTransformation vagy HDRMultiscaleTransform |
| 12 | Helyi kontraszt | LocalHistogramEqualization |
| 13 | Végső kontraszt | CurvesTransformation |
| 14 | Porfelhők | CurvesTransformation |
| 15 | Csatornák összehangolása | LinearFit |
| 16 | Paletta | PixelMath |
| 17 | Színátmenet kiegyenlítése | GradientCorrection |
| 18 | Zöld elszíneződés | SCNR |
| 19 | Lila elszíneződés | Invert, SCNR |
| 20 | Por és háttér színe | ColorSaturation vagy CurvesTransformation |
| 21 | Színek elmosása | Convolution |
| 22 | Egyesítés és telítettség | LRGBCombination, CurvesTransformation |
| 23 | Háttér színe maszkkal | Convolution, CurvesTransformation, PixelMath |
| 24 | Utolsó zajszűrés | NoiseXTerminator |
| 25 | Csillagok visszatétele | HistogramTransformation, SCNR, PixelMath |
| 26 | Csillagok színe | CurvesTransformation, PixelMath |

**Háttér színe maszkkal:** a script a részletkép fényességéből maszkot készít, amely a célpontot védi, és csak a háttér színességét csökkenti. Kis célpontnál hasznos, például planetáris ködnél. A script a változatlant ajánlja, ha a köd kitölti a képet, ha halvány derengés van a célpont körül, vagy ha a „Por és háttér színe” lépésben sötétkék hátteret választottál, mert azt kiszürkítené. Ha induláskor azt adod meg, hogy a köd vagy a por kitölti a képet, a script nem szürkíti ki a halvány részeket háttérként: ezt a mérésnél is előbbre veszi.

**Paletták:** három csatornával SHO, Foraxx, HSO és HOO; H-alfa + OIII képből HOO és dinamikus HOO; H-alfa + SII képből vörös köd, meleg vörös köd, HSS és SHH. A **Saját keverés...** gombbal százalékban is megadhatod, melyik csatornából mennyi kerüljön a vörösbe, a zöldbe és a kékbe.

**Asztrometria:** egyik script kész képei sem kapják meg az eredeti kép asztrometriai megoldását és FITS-kulcsszavait, mert a visszaírásuk nagyon lassú lehet, vagy lefagyaszthatja a PixInsightot. Ha kell az asztrometria, futtasd le a kész képen az ImageSolvert; az objektum nevét és a fókusztávolságot ilyenkor neked kell megadnod.

**Háttér:** ha a köd az egész képet kitölti, a script nem tudja biztosan megkülönböztetni a háttértől. Ezeknél a lépéseknél a saját szemednek higgy.

**Guided Star Recombination:** nyisd meg a csillagtalan kész képet (`_kidolgozott` vagy `_processed` végű név) és a lineáris RGB csillagképet (`_csillagok_RGB` vagy `_stars_RGB` végű név). Ezeket a többcsatornás script nyitja meg, ha a csillagok előtt a „Befejezés itt” gombot nyomod.

### Mindegyik scripthez

**Háttérpontok a mono, az LRGB és a többcsatornás scriptben:** ezek is megkérdezik az indító ablakban, mi van a képen, és a gradiens eltávolítása előtt zöld négyzetekkel megmutatják, hol látnak valódi hátteret (részletesen az OSC scriptnél). A „DBE a pontokkal” változat ezekhez igazítja a hátteret. Több csatornánál mindegyik ugyanazokat a pontokat használja, és csak oda kerül pont, ahol egyik csatornán sem látszik köd; a script egyszer kérdez, később a „Pontok módosítása” gombbal változtathatsz. Ha a köd kitölti a képet, a script a DBE-t csak akkor ajánlja, ha sokkal jobb a többinél, mert a halvány ködöt is háttérnek nézheti.

Bármikor visszaléphetsz, és a nyújtáson (a többcsatornásnál a részletkép, a paletta és az egyesítés, az LRGB-nél az egyesítés lépésén is) kívül bármelyik lépést kihagyhatod. A képeket görgővel nagyíthatod, húzással mozgathatod, és mindegyik együtt mozog. Az ablak minden lépésnél a képernyőhöz és a képekhez igazodik; ha átméretezed, az csak arra a lépésre érvényes.

Az élesítés és a zajszűrés változatai egy kivágaton készülnek, a kiválasztott a teljes képen fut le. A script előtte megkérdezi, a kép melyik részén próbálja ki a változatokat: kattints oda, ami érdekel. A **Másik részlet** gombbal később is válthatsz.

**Nagyon fényes csillag:** ha van ilyen a képen, a script az élesítésnél a „Csak csillagjavítást” ajánlja, a ködöt pedig a csillagok leválasztása után külön élesíti. Így kisebb az esélye, hogy a csillag helyén gyűrű marad.

**Mérések:** a legtöbb lépésnél a konzolra kerülnek az ajánlás alapjául szolgáló számok, például a sarkok fényessége, a maradék szemcse vagy a majdnem fekete rész aránya. Ezek segítenek dönteni, de a képet a te szemed látja.

**Választások listája:** a végén a script az eredeti kép mappájába egy szövegfájlt ment, benne minden lépéssel, a választásoddal, a mérésekkel és a javaslattól való eltérésekkel.

**Megállás, később folytatom** (a Guided Star Recombination kivételével): bármelyik lépésnél megállhatsz, például hogy kézzel retusálj, vagy másnap folytasd. A script az aktuális lépés előtti állapotot menti az eredeti kép melletti `pause_temp` mappába, és nyitva hagyja a munkaképeket. Ezeken azt csinálsz, amit szeretnél, csak ne vágd, ne forgasd és ne méretezd át őket. A következő indításkor a script megkérdezi, folytassa-e, és a módosított képekkel megy tovább. A listában jelzi, hol módosítottál kézzel. Ilyenkor egy rövid megjegyzést is kér arról, mit csináltál, és azt is beírja a listába. A végén megkérdezi, törölje-e a megállások ideiglenes fájljait. Az LRGB és a Multichannel script „Csillagok színe” lépésénél nem lehet megállni; ott lépj vissza egyet.

**Korábbi választások betöltése** (a Guided Star Recombination kivételével): induláskor betöltheted egy korábbi kidolgozás txt-fájlját, és a script a választásaidat magától lefuttatja, a végéig vagy egy megadott lépésig. A fájl végén lépés = választás párok vannak, például `9 = 2`. A második számot átírhatod, a `0` kihagyja a lépést. A Multichannel script a saját keverésű palettát is visszatölti, a százalékai a fájlban átírhatók. Ha a lista SPCC-t kér, de nincs asztrometriai megoldás, vagy az LRGB scriptnél más szűrőkészlet van kiválasztva, a script már az induláskor szól. A kézi módosításokat nem tudja megismételni: ott megkérdezi, megálljon-e. A régebbi, számpárok nélküli listákat is beolvassa. A lista fájlneve tartalmazza a script nevét (például `H_Multichannel_valasztasok_…`), és ha egy másik script listáját töltöd be, a script figyelmeztet. Ha a lista futása közben megáll, a lépés ablakában kiírja, miért.

A **Súgó** gomb erre az oldalra vezet. Az értékeket a fájlok elején, a BEÁLLÍTÁSOK résznél írhatod át.

### FITS kulcsszavak kiírása szövegfájlba

A **FITS Keywords To Text** (**Script > Utilities > FITS Keywords To Text**) a képek FITS kulcsszavait írja txt-fájlba: a nevüket, az értéküket és a megjegyzésüket. A képeket csak olvassa, nem módosítja. Nem kellenek hozzá az XTerminator modulok.

**Honnan olvashat** (egy listában vegyesen is):
- **Megnyitott képek:** a PixInsightban nyitva lévő képekből, egyszerre többől is. A pillanatnyi kulcsszavakat írja ki, a még el nem mentett módosításokkal együtt.
- **Fájlok hozzáadása:** XISF, FITS, FIT és FTS fájlokból.
- **Mappa hozzáadása:** egy mappa összes ilyen fájljából, kérésre az almappákkal együtt.

**Mit készíthet:**
- **Külön txt minden képhez:** például `master.xisf_keywords.txt`, oszlopokba rendezve.
- **Közös táblázat** (`FITS_keywords_table.txt`): soronként egy kép, oszloponként egy kulcsszó, tabulátorral elválasztva. A COMMENT és a HISTORY sorok ebből kimaradnak. Excelbe az Adatok > Szövegből importtal töltsd be, és tizedesjelnek a pontot add meg, különben a magyar Excel egyes számokat dátumnak vehet.

A txt a kép mellé kerül, vagy az általad választott mappába. El nem mentett képnél a script megkérdezi, hová tegye. Meglévő fájlt nem ír felül, hanem sorszámot tesz az új nevébe.

Fájloknál csak a fejlécet olvassa be, a képpontokat nem. Ha ez valamelyiknél nem sikerül, a háttérben megnyitja a képet, kiolvassa a kulcsszavakat, majd bezárja; erről a konzolon figyelmeztetést ír.

### Nyers és kész képek kiértékelése

Az **Astro Image Check** (**Script > Utilities > Astro Image Check**) megméri a nyers, még nem nyújtott mastert vagy a kész képet, és pontonként értékeli: rendben van, figyelni kell rá, vagy gond van vele. A képet csak olvassa, nem módosítja. Nem kellenek hozzá az XTerminator modulok.

| | Nyers master | Kész kép |
|---|---|---|
| **Háttér** | gradiens és iránya, foltok, színes gradiens, hibás szélek | ugyanezek (a színes gradiens helyett színfoltok), továbbá színeltolódás, sötét udvar a célpont körül |
| **Fényesség** | a háttér és a célpont fényessége 0–1 skálán, a háttéré csatornánként is | ugyanezek |
| **Zaj** | a célpont jele a zajhoz képest, zaj csatornánként, csíkozás | szemcsés és foltos zaj, csíkozás |
| **Fény és szín** | fekete és telített képpontok | fekete képpontok, beégés, telítettség, zöld és lila elszíneződés |
| **Csillagok** | méret (FWHM), alak, sarkok, sűrűség, fedett terület | ugyanezek, továbbá a csillagok színe és a sötét gyűrűk |
| **Egyéb** | asztrometriai megoldás, hiányzó debayer | – |

1. Válassz egy megnyitott képet vagy egy fájlt, és nyomd meg a **Kiértékelés** gombot. Ha az automatikus felismerés téved, add meg, hogy nyers vagy kész kép-e, és mi van rajta.
2. Felül a legfontosabb teendők vannak. A táblázat egy sorára kattintva magyarázatot és tanácsot kapsz.
3. Három nézet közül választhatsz: a kép, a **kiemelt háttér** (ötszörösre nagyított eltérések), valamint a sarkok és a közép eredeti méretben.
4. A **Jelölések** a képen is megmutatják, mit hol keress: a legsötétebb foltot, a sötét udvart, a levágandó szélt és a megnyúlt csillagok irányát.
5. A jelentés txt-be menthető.

**Előtte és utána:** a script bezárás után is megjegyzi az utolsó mérést. Zárd be, módosítsd a képet, majd indítsd újra: ha ugyanaz a kép az aktív, magától újraméri, és a táblázatban jelzi, mi javult és mi romlott. A **Változás** nézet egymásra illeszti a két képet: kék, ahol most sötétebb, narancs, ahol világosabb. Így látszik, ha egy lépés halvány részletet vitt el. Két különböző feldolgozás is összevethető vele, ha ugyanarról a masterről készült, és nincs elforgatva vagy átméretezve. Ha a másik kép más célpontot mutat, a script nem hasonlítja össze őket. Az **Előző mérés elfelejtése** gomb törli a korábbi mérések adatait.

A bal alsó háromszöget a munkaterületre húzva ikont készíthetsz a scriptből.

**Jó tudni:** a határértékei még finomodnak. A csillagok száma szálas ködöknél csak becslés. Ha a köd kitölti a képet, a gradienst nem lehet biztosan megkülönböztetni tőle; ezt a script jelzi. Az ítélet segítség, nem helyettesíti a saját szemedet.

### Hibajelzés

Nyiss egy hibajegyet az Issues fülön, és írd meg:

- a PixInsight verzióját
- a konzol piros sorait
- a konzol végén lévő „A választásaid” listát
- melyik scriptet használtad, milyen szűrővel és milyen témáról készült a kép

### Készítette

Ötlet, tesztelés: Catpool72. A kódot a Claude nevű MI írta.

---

## English

![The sharpening step: three variants side by side, with the recommended one marked](images/screenshot-en.png)

*The sharpening step of the mono script: Sh2-114, H-alpha*

PixInsight scripts that guide you step by step through processing an image:

- **Guided Mono Processing**: for mono images (H-alpha, OIII, SII, luminance or any other filter)
- **Guided OSC Processing**: for one-shot-color (OSC) images, broadband or dual-band
- **Guided LRGB Processing** (new): for mono images taken with L, R, G and B filters
- **Guided Multichannel Processing**: for several narrowband filters: H-alpha + SII + OIII, H-alpha + OIII or H-alpha + SII, with optional RGB stars
- **Guided Star Recombination**: a small helper that puts RGB stars back onto a finished starless image
- **[FITS Keywords To Text](#writing-fits-keywords-to-a-text-file)** (new): a standalone utility that writes the keywords of FITS and XISF images to text files
- **[Astro Image Check](#checking-masters-and-finished-images)** (new): a standalone utility that measures an unprocessed master or a finished image and explains what is good, what needs attention and what to do

At each step it shows 2–5 variants side by side, marks the one it recommends and explains why. You choose, and the script moves on.

> **Test version.** On real data, the mono script has so far been tried on two H-alpha images (Sh2-114 and NGC 7822; 10" f/4.7 Newtonian, ASI1600MM), the OSC script on nine images, including IC 1795, IC 2169, M42, M45, NGC 2264, NGC 6946, NGC 6960 and NGC 7023, and the multichannel script on eight targets (Sh2-171, Sh2-114, Sh2-155, IC 1396A, IC 1805, Sh2-173, NGC 6888 and NGC 7822). The LRGB script has so far been run on two real targets, the galaxy M101 and the globular cluster M13. Pausing and continuing has not been tried on real data in the LRGB script yet. The scripts never modify your original image.

### Requirements

- PixInsight 1.9.4 or newer
- BlurXTerminator, NoiseXTerminator and StarXTerminator
- a linear (unstretched) master: mono, or debayered color for the OSC script
- for the multichannel script, at least two linear, registered mono masters of the same size: H-alpha plus SII or OIII
- for the LRGB script, registered R, G and B masters of the same size, or a combined linear RGB image; L is optional
- for SPCC in the OSC and LRGB scripts, an astrometric solution (ImageSolver) and an installed Gaia DR3/SP database. Without them it falls back to a simpler color calibration.

### Installing from PixInsight (recommended)

1. Open **Resources > Updates > Manage Repositories**.
2. Click **Add** and enter this address, including the trailing slash:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. Click **OK**, then run **Resources > Updates > Check for Updates**.
4. Apply the update and restart PixInsight.
5. The scripts appear under **Script > Utilities > Guided Processing**. FITS Keywords To Text and Astro Image Check appear directly under **Script > Utilities**.

The repository is unsigned, so PixInsight shows a warning before downloading. This is expected. Check for Updates will also offer later versions.

### Running without installing

Download [GuidedMonoProcessing.js](GuidedMonoProcessing.js), [GuidedOSCProcessing.js](GuidedOSCProcessing.js), [GuidedLRGBProcessing.js](GuidedLRGBProcessing.js), [GuidedMultichannelProcessing.js](GuidedMultichannelProcessing.js), [GuidedStarRecombination.js](GuidedStarRecombination.js), [FITSKeywordsToText.js](FITSKeywordsToText.js) or [AstroImageCheck.js](AstroImageCheck.js) (Download raw file) and run it with **Script > Execute Script File**.

### Using it

Open the linear master, make it the active image and start the script. The multichannel and LRGB scripts first ask which image was taken with which filter. It starts in Hungarian: click **EN** in the top right corner of the window to switch to English. The script remembers your choice.

Save the finished image at the end, because the script does not save it.

### Steps of the mono script

| # | Step | PixInsight process |
|---|---|---|
| 1 | Crop edges | Crop |
| 2 | Sharpening | BlurXTerminator |
| 3 | Star removal | StarXTerminator, PixelMath |
| 4 | Nebula sharpening (only if “Star correction only” was chosen in step 2) | BlurXTerminator |
| 5 | Gradient removal | GradientCorrection or DynamicBackgroundExtraction |
| 6 | Noise reduction | NoiseXTerminator |
| 7 | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 8 | Highlight compression | CurvesTransformation or HDRMultiscaleTransform |
| 9 | Dust and faint detail | CurvesTransformation |
| 10 | Local contrast | LocalHistogramEqualization |
| 11 | Final contrast | CurvesTransformation |
| 12 | Final noise reduction | NoiseXTerminator |
| 13 | Star recombination | HistogramTransformation, PixelMath |

### Steps of the OSC script

![IC 1795, the Fish Head Nebula, processed with Guided OSC Processing](images/ic1795-osc.jpg)

*IC 1795 (Fish Head Nebula), OSC, dual-band calibration*

| # | Step | PixInsight process |
|---|---|---|
| 1 | Color calibration | SpectrophotometricColorCalibration or ColorCalibration |
| 2 | Green cast | SCNR |
| 3 | Crop edges | Crop |
| 4 | Sharpening | BlurXTerminator |
| 5 | Star removal | StarXTerminator, PixelMath |
| 6 | Nebula sharpening (only if “Star correction only” was chosen in step 4) | BlurXTerminator |
| 7 | Gradient removal | GradientCorrection or DynamicBackgroundExtraction, PixelMath |
| 8 | Noise reduction | NoiseXTerminator |
| 9 | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 10 | Highlight compression | CurvesTransformation or HDRMultiscaleTransform |
| 11 | Dust and faint detail | CurvesTransformation |
| 12 | Local contrast | LocalHistogramEqualization |
| 13 | Final contrast | CurvesTransformation |
| 14 | Color cast | Convolution, SCNR, Invert, PixelMath |
| 15 | Saturation | CurvesTransformation |
| 16 | Background color with a mask | Convolution, CurvesTransformation, PixelMath |
| 17 | Final noise reduction | NoiseXTerminator |
| 18 | Star recombination | HistogramTransformation, SCNR, PixelMath |
| 19 | Star color | SCNR, CurvesTransformation, PixelMath |

**Color calibration:** SPCC runs in both broadband and dual-band (H-alpha + OIII) mode, and the script measures which one fits the stars better. Images taken with a light pollution filter (CLS, IDAS) need the broadband mode even if the dual-band scatter is lower; if the broadband fit is good as well, the script recommends that one. If the astrometric solution of the image is wrong, it rejects the SPCC result and asks you to run ImageSolver again. Broadband mode assumes a Sony color sensor; for other sensors, edit the `spccSzurok` line at the top of the file.

**Target type:** in the start window you can say what is in the image: a galaxy or another small target, a star cluster, a nebula with dark background, or nebulosity that fills the frame. This tells the script what to treat as background and which variants to recommend. If you leave it unset, the script decides from its measurements.

**Background points:** before step 7 the script marks with green squares where it sees real background. If a square is on a nebula or galaxy, click it to remove it; click an empty dark spot to add one. There should be points in the corners and along the edges too. For galaxies and clusters the script places the points more densely, but leaves a wide zone around the galaxy empty; do not add points there, because DBE might remove the faint outer arms. You can also change the target type in this window. The stretch also uses these points to set a neutral background. They are saved in the list of choices, so the processing can be repeated.

**Gradient removal:** besides leaving the image unchanged, there are seven variants. Five use GradientCorrection: even slope, curved gradient (when the corners are brighter than the middle of the image), full, curved in two passes, and curved with strong corners. The last two even out more, but may remove faint nebulosity. Two run DBE with the background points: “DBE with the points” evens out both brightness and color, “DBE, keeps color” only brightness. DBE spares the nebula better, because it only follows the points; it needs at least 8 of them. The recommendation is measured at separate check points that DBE does not use. If the background is uneven, the script also recommends a more careful choice for the stretch and for the dust step.

**Colors:** the “Color cast” step removes the greenish and purplish tint that shows up after the stretch, before saturation. It also detects a weak purple or green tint that saturation would bring out. “Purple, faint parts” protects bright pink areas, such as the hydrogen regions of galaxies, with a brightness mask; where there are none, the script recommends removing it from the whole image, so that the hue stays uniform. “Green, and faint purple” does the same and removes green as well. “Green, and true purple” removes purple only where both red and blue are stronger than green, so the color of red nebulae stays; the script recommends it for broadband images with colorful nebulosity and a purplish or greenish background. For other red or teal nebulae it recommends leaving the image unchanged, because the color of the nebula would be lost too. The script also measures how patchy the background color is relative to its brightness, and recommends a gentler variant if bringing out the dust or the stronger saturation would make it patchy. “Star color” gives stars whitened by the stretch stronger colors and removes their purple cast, while the nebula stays the same.

**Neutral background:** the stretch aligns the three channels to the dark parts of the image, not to the median of the whole image. The background stays neutral even if a blue or red nebula fills much of the frame. For more control, you can pause before the noise reduction and run BackgroundNeutralization yourself with a preview on an area without nebulosity.

**Background color with a mask:** a mask protects the target, and only the background loses color. Separated stars are not affected. There are three kinds of masks: If you set at the start that nebulosity or dust fills the frame, the script trusts this more than its own measurement, and it does not treat the faint parts as background.
- **Mild, Medium, Strong:** the mask is made from the brightness of the image. Use it for images with a dark background, such as galaxies.
- **Weak colors, mild and strong:** the mask follows color and only reduces it where it is weak. It also works for dusty nebulae that fill the frame. It takes some color from faint dust as well, and with the strong variant the more vivid patches of the background may stand out from the gray around them, so the script recommends the mild one.
- **Strong, higher threshold:** this mask also follows brightness, but reaches color patches slightly above the background too. Use it for small targets such as galaxies. The faintest outskirts of the target also turn greyer.

If the background is not patchy, or neither mask would help, the script recommends leaving the image unchanged.

### Steps of the LRGB script

L provides the detail (without it, the average of R, G and B), and R, G and B, calibrated and stretched together, provide the color. The stars come back from the RGB image in their own colors.

| # | Step | PixInsight process |
|---|---|---|
| 1 | Color calibration | SpectrophotometricColorCalibration or ColorCalibration |
| 2 | Crop edges | Crop |
| 3 | Sharpening | BlurXTerminator |
| 4 | Star removal | StarXTerminator, PixelMath |
| 5 | Nebula sharpening (only if “Star correction only” was chosen in step 3) | BlurXTerminator |
| 6 | Background: L | GradientCorrection or DynamicBackgroundExtraction |
| 7 | Background: color | GradientCorrection or DynamicBackgroundExtraction |
| 8 | Noise reduction | NoiseXTerminator |
| 9 | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 10 | Highlight compression | CurvesTransformation or HDRMultiscaleTransform |
| 11 | Local contrast | LocalHistogramEqualization |
| 12 | Final contrast | CurvesTransformation |
| 13 | Dust clouds | CurvesTransformation |
| 14 | Color gradient removal | GradientCorrection |
| 15 | Green cast | SCNR |
| 16 | Dust and background tone | ColorSaturation or CurvesTransformation |
| 17 | Color blur | Convolution |
| 18 | Combination and saturation | LRGBCombination, CurvesTransformation |
| 19 | Purple cast | Convolution, Invert, SCNR, PixelMath |
| 20 | Background color with a mask | Convolution, CurvesTransformation, PixelMath |
| 21 | Final noise reduction | NoiseXTerminator |
| 22 | Star recombination | HistogramTransformation, SCNR, PixelMath |
| 23 | Star color | Invert, SCNR, CurvesTransformation, PixelMath |

**Filters:** SPCC uses the curves of the filter set chosen in the start window, taken from PixInsight's own filter database. The script remembers the last choice. The camera sensitivity is taken as the “Ideal QE curve”; you can change it in the `qe` line at the top of the file. For SPCC, at least one of the images needs an astrometric solution.

**Neutral background:** the stretch aligns the three channels to the dark parts of the image, not to the median of the whole image. The background stays neutral even if a blue or red nebula fills much of the frame.

**Purple cast:** where the green channel is weaker (for example because of a flat-field error), a purplish glow can remain in the faint parts. “Faint parts only” removes it and protects the bright pink hydrogen regions of galaxies with a brightness mask. Skip this step for faint pink nebulae, where the color may be real.

**Background color with a mask:** the script makes a mask from the brightness of the detail image. It protects the galaxy or nebula, and only the background loses color. The color patches of the background disappear while the target keeps its color. Separated stars are not affected. If the target fills the frame, the script recommends leaving the image unchanged; if there is real faint dust around it, choose a milder variant. If you set at the start that nebulosity or dust fills the frame, the script trusts this more than its own measurement, and it does not treat the faint parts as background.

**Star color:** before strengthening the colors, the script removes the purple cast from the stars. For a galaxy, check the pink hydrogen regions too: if StarXTerminator took them for stars, they may turn white. “Unchanged” keeps their color.

### Steps of the multichannel script

![Sh2-171, the Teddy Bear Nebula, in the SHO palette](images/sh2-171-sho.jpg)

*Sh2-171 (Teddy Bear Nebula), H-alpha + SII + OIII, SHO palette*

![Sh2-114 from H-alpha and SII with RGB stars](images/sh2-114-ha-sii.jpg)

*Sh2-114, H-alpha + SII, red nebula palette, RGB stars*

![IC 1396A, the Elephant's Trunk Nebula, in the SHO palette](images/ic1396a-sho.jpg)

*IC 1396A (Elephant's Trunk Nebula), H-alpha + SII + OIII, SHO palette*

![NGC 7822 in the SHO palette](images/ngc7822-sho.jpg)

*NGC 7822, H-alpha + SII + OIII, SHO palette*

A sharp mono image (usually H-alpha) provides the detail, slightly blurred channels provide the color, and the stars are added back separately at the end.

| # | Step | PixInsight process |
|---|---|---|
| 1 | Crop edges | Crop |
| 2 | Sharpening | BlurXTerminator |
| 3 | Star removal | StarXTerminator, PixelMath |
| 4 | Nebula sharpening (only if “Star correction only” was chosen in step 2) | BlurXTerminator |
| 5–7 | Background, per channel | GradientCorrection or DynamicBackgroundExtraction |
| 8 | Noise reduction | NoiseXTerminator |
| 9 | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 10 | Detail image | PixelMath |
| 11 | Highlight compression | CurvesTransformation or HDRMultiscaleTransform |
| 12 | Local contrast | LocalHistogramEqualization |
| 13 | Final contrast | CurvesTransformation |
| 14 | Dust clouds | CurvesTransformation |
| 15 | Channel matching | LinearFit |
| 16 | Palette | PixelMath |
| 17 | Color gradient removal | GradientCorrection |
| 18 | Green cast | SCNR |
| 19 | Magenta cast | Invert, SCNR |
| 20 | Dust and background tone | ColorSaturation or CurvesTransformation |
| 21 | Color blur | Convolution |
| 22 | Combination and saturation | LRGBCombination, CurvesTransformation |
| 23 | Background color with a mask | Convolution, CurvesTransformation, PixelMath |
| 24 | Final noise reduction | NoiseXTerminator |
| 25 | Star recombination | HistogramTransformation, SCNR, PixelMath |
| 26 | Star color | CurvesTransformation, PixelMath |

**Background color with a mask:** the script makes a mask from the brightness of the detail image. It protects the target, and only the background loses color. It is useful for small targets such as planetary nebulae. The script recommends leaving the image unchanged if the nebula fills the frame, if there is a faint glow around the target, or if you chose the navy background in the “Dust and background tone” step, because the mask would turn it gray. If you set at the start that nebulosity or dust fills the frame, the script trusts this more than its own measurement, and it does not treat the faint parts as background.

**Palettes:** SHO, Foraxx, HSO and HOO with three channels; HOO and dynamic HOO from H-alpha + OIII; red nebula, warm red nebula, HSS and SHH from H-alpha + SII. With the **Custom mix...** button you can set how many percent of each channel goes into red, green and blue.

**Astrometry:** the finished images of the scripts do not carry over the astrometric solution or the FITS keywords of the original, because writing them back can be very slow or freeze PixInsight. If you need a solution, run ImageSolver on the finished image; you will have to enter the object name and the focal length yourself.

**Background:** when the nebula fills the whole frame, the script cannot reliably tell it from the background. Trust your own eyes in these steps.

**Guided Star Recombination:** open the finished starless image (name ending in `_processed`) and the linear RGB star image (name ending in `_stars_RGB`). The multichannel script opens both if you click "Finish here" before the star step.

### All scripts

**Background points in the mono, LRGB and multichannel scripts:** these also ask in the start window what is in the image, and before gradient removal they mark with green squares where they see real background (details in the OSC section). The “DBE with the points” variant fits the background to these points. With several channels all of them use the same points, and a point is only placed where no channel shows nebulosity; the script asks once, and you can change the points later with “Edit the points”. If nebulosity fills the frame, DBE is recommended only when it is much better than the rest, because it may take faint nebulosity for background.

You can go back at any time and skip any step except the stretch (in the multichannel script, also except the detail image, palette and combination steps; in the LRGB script, the combination step). Zoom with the mouse wheel and drag to pan; all variants move together. In every step the window adapts to your screen and to the images; if you resize it, that applies to that step only. The sharpening and noise reduction variants are computed on a crop, and the one you choose is then applied to the full image. The script first asks which part of the image to use for the preview: click the area you are interested in. You can change it later with the **Another area** button.

**Very bright star:** if there is one in the image, the script recommends “Star correction only” in the sharpening step and sharpens the nebula separately after star removal. This makes it less likely that a ring is left where the star was.

**Measurements:** in most steps the numbers behind the recommendation are printed to the console, such as the brightness of the corners, the remaining grain or the share of almost black areas. They help you decide, but trust your own eyes.

**List of choices:** at the end the script saves a text file in the folder of the original image, with every step, your choice, the measurements and where you differed from the recommendation.

**Pause, continue later** (except in Guided Star Recombination): you can pause at any step, for example to retouch by hand or to continue the next day. The script saves the state before the current step in a `pause_temp` folder next to the original image and leaves the working images open. Do whatever you like with them, but do not crop, rotate or resize them. The next time you start the script, it asks whether to continue and goes on with the modified images. The list of choices notes where you made changes by hand. It also asks for a short note about what you did and adds it to the list. At the end it asks whether to delete the temporary files of the pauses. In the LRGB and Multichannel scripts you cannot pause at the “Star color” step; go back one step there.

**Loading earlier choices** (except in Guided Star Recombination): at the start you can load the txt file of an earlier processing, and the script runs your choices by itself, to the end or up to a given step. The end of the file has step = choice pairs, for example `9 = 2`. You can change the second number; `0` skips the step. The Multichannel script also restores a custom palette mix, and you can edit its percentages in the file. If the list asks for SPCC but there is no astrometric solution, or a different filter set is selected in the LRGB script, the script warns you at the start. It cannot repeat changes made by hand: there it asks whether to stop. Older lists without the pairs can be loaded too. The file name of the list contains the name of the script (for example `H_Multichannel_choices_…`), and the script warns you if you load the list of another script. If it stops while running a list, the window of the step tells you why.

The **Help** button leads to this page.

### Writing FITS keywords to a text file

**FITS Keywords To Text** (**Script > Utilities > FITS Keywords To Text**) writes the FITS keywords of your images to txt files: name, value and comment. It only reads the images and does not change them. It does not need the XTerminator modules.

**Sources** (can be mixed in one list):
- **Open images:** one or more images open in PixInsight. The current keywords are written, including changes you have not saved yet.
- **Add files:** XISF, FITS, FIT and FTS files.
- **Add folder:** all such files in a folder, with its subfolders if you like.

**Output:**
- **A separate txt for each image:** for example `master.xisf_keywords.txt`, aligned in columns.
- **One table** (`FITS_keywords_table.txt`): a row for each image and a column for each keyword, separated by tabs. COMMENT and HISTORY lines are left out. When importing it into a spreadsheet, set the decimal separator to a point.

The txt file goes next to the image or to a folder you choose. For an image that has not been saved yet, the script asks where to put it. Existing files are not overwritten; the new file gets a number in its name.

For files, only the header is read, not the pixels. If that fails, the script opens the image in the background, reads the keywords and closes it again, with a warning in the console.

### Checking masters and finished images

**Astro Image Check** (**Script > Utilities > Astro Image Check**) measures an unprocessed, not yet stretched master or a finished image and rates it point by point: good, needs attention, or problem. It only reads the image and does not change it. It does not need the XTerminator modules.

| | Unprocessed master | Finished image |
|---|---|---|
| **Background** | gradient and its direction, patches, color gradient, bad edges | the same (color patches instead of the color gradient), plus color cast, dark halo around the target |
| **Brightness** | background and target brightness on a 0–1 scale, the background by channel too | the same |
| **Noise** | target signal compared with noise, noise by channel, banding | fine and blotchy noise, banding |
| **Light and color** | black and saturated pixels | black pixels, burnt-out parts, saturation, green and purple casts |
| **Stars** | size (FWHM), shape, corners, density, covered area | the same, plus star color and dark rings |
| **Other** | astrometric solution, missing debayer | – |

1. Choose an open image or a file and press **Evaluate**. If the automatic detection is wrong, set whether the image is unprocessed or finished, and what is in it.
2. The most important things to do are at the top. Click a row of the table for an explanation and advice.
3. There are three views: the image, the **exaggerated background** (differences magnified five times), and the corners and center at original size.
4. **Marks** show on the image where to look: the darkest patch, the dark halo, the edges to crop and the direction of elongated stars.
5. The report can be saved as txt.

**Before and after:** the script remembers the last measurement after you close it. Close it, change the image and start it again: if the same image is active, it measures it again by itself and shows in the table what got better or worse. The **Changes** view aligns the two images: blue is darker now, orange is brighter. This reveals a step that removed faint detail. You can also compare two different processings of the same master, as long as they are not rotated or resized. If the other image shows a different target, the script does not compare them. The **Forget previous** button clears the data of earlier measurements.

Drag the triangle at the bottom left to the workspace to make an icon of the script.

**Good to know:** the thresholds are still being tuned. The star count is only an estimate in nebulae full of filaments. If nebulosity fills the frame, it cannot be reliably told apart from a gradient; the script says so. The ratings are a help and do not replace your own eyes.

### Reporting problems

Open an issue and include:

- your PixInsight version
- the red lines from the process console
- the "Your choices" list printed at the end of the console
- which script you used, the filter and the target

### Credits

Idea and testing: Catpool72. The code was written by Claude, an AI model.
