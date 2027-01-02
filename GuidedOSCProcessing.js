// ============================================================================
// GuidedOSCProcessing.js - kérdezve vezetett kidolgozás színes (OSC) kamera képeihez
//
// Minden lépésnél két-három változatot számol ki, egymás mellett mutatja őket,
// megjelöli, melyiket javasolja és miért, majd a választásoddal megy tovább.
//
// Kell hozzá: PixInsight 1.9.4 vagy újabb, BlurXTerminator, NoiseXTerminator,
// StarXTerminator. Bemenet: egy lineáris (még nem nyújtott) színes kép.
// Az eredeti képhez nem nyúl, végig másolaton dolgozik.
//
// A képet kizárólag PixInsight-folyamatok módosítják, mindig a teljes képen.
// Nincs benne pixelpótlás, retusálás vagy saját képlettel végzett keverés.
// PixelMath csak a csillagoknál van: kivonás a leválasztáskor és szokásos
// "screen" összeadás a visszatételkor.
//
// Leírás, új változatok, hibajelzés: https://github.com/Catpool72/MonoKidolgozo
// ============================================================================

#engine v8

#feature-id    GuidedOSCProcessing : Utilities > Guided Processing > Guided OSC Processing
#feature-info  Guided step-by-step processing of a linear one-shot-color (OSC) image with side-by-side variants (user interface in Hungarian and English).

var HK_TITLE   = "Guided OSC Processing";
var HK_VERSION = "1.33";

// ---------------------------------------------------------------------------
// NYELV / LANGUAGE
// ---------------------------------------------------------------------------

// Közös a mono scripttel, így a nyelvet csak egyszer kell kiválasztani.
var HK_LANG_KEY = "GuidedMonoProcessing/language";
var hkLang = "hu";
var hkLangChosen = false;   // választott-e már nyelvet a felhasználó

function hkLoadLanguage()
{
   try
   {
      let v = String( Settings.read( HK_LANG_KEY, DataType.String ) );
      if ( v == "hu" || v == "en" )
      {
         hkLang = v;
         hkLangChosen = true;
      }
   }
   catch ( e )
   {
      // Nincs mentett beállítás: marad a magyar.
   }
}

function hkSetLanguage( lang )
{
   hkLang = lang;
   hkLangChosen = true;
   try
   {
      Settings.write( HK_LANG_KEY, DataType.String, lang );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A nyelvet nem sikerült megjegyezni: ", "Could not save the language setting: " ) + e );
   }
}

// Kétnyelvű szöveg: mindig az éppen beállított nyelven íródik ki, ezért a nyelv
// a változatok újraszámolása nélkül átkapcsolható. %1, %2 = behelyettesített érték.
class HKText
{
   constructor( hu, en, args )
   {
      this.hu = hu;
      this.en = en;
      this.args = args;
   }

   toString()
   {
      return this[hkLang].replace( /%(\d)/g, ( m, n ) => String( this.args[n - 1] ) );
   }
}

function L( hu, en, ...args )
{
   return new HKText( hu, en, args );
}

// ---------------------------------------------------------------------------
// BEÁLLÍTÁSOK - ezeket nyugodtan átírhatod
// ---------------------------------------------------------------------------

var HK = {
   // A lassú lépések (BlurX, NoiseX) változatai ekkora kivágaton készülnek,
   // utána csak a kiválasztott fut le a teljes képen.
   probaSzelesseg: 1200,
   probaMagassag:  900,

   blurx: [
      { nev: L( "Csak csillagjavítás", "Star correction only" ), correct_only: true,  stars: 0.00, nonstellar: 0.00 },
      { nev: L( "Mérsékelt élesítés", "Moderate sharpening" ),  correct_only: false, stars: 0.45, nonstellar: 0.60 },
      { nev: L( "Erős élesítés", "Strong sharpening" ),       correct_only: false, stars: 0.60, nonstellar: 0.90 }
   ],
   noisex:   [ 0.50, 0.70, 0.85 ],   // zajszűrés a lineáris, csillagtalan képen
   // Nyújtás: [ a háttér (medián) célszintje, a legfényesebb 1% határának célszintje ]
   nyujtas:  [ [ 0.14, 0.46 ], [ 0.17, 0.55 ], [ 0.21, 0.63 ] ],
   // Fényes részek görbével: [ bemenet, kimenet ] pontok, enyhe és erős változat
   csucs: [
      [ [ 0, 0 ], [ 0.45, 0.45 ], [ 0.62, 0.60 ], [ 0.78, 0.71 ], [ 0.90, 0.79 ], [ 0.97, 0.87 ], [ 1, 0.96 ] ],
      [ [ 0, 0 ], [ 0.40, 0.40 ], [ 0.58, 0.55 ], [ 0.75, 0.65 ], [ 0.88, 0.71 ], [ 0.96, 0.79 ], [ 1, 0.92 ] ]
   ],
   hdr:      [ 8, 6 ],               // HDRMultiscaleTransform rétegszám: több réteg = enyhébb hatás
   por:      [ 0.50, 1.00 ],         // porfelhők kiemelése: 1 = teljes, 0,5 = fele annyi
   lhe:      [ 0.25, 0.50 ],         // LocalHistogramEqualization mértéke
   vegsoZaj: [ 0.10, 0.35, 0.70 ],   // zajszűrés a nyújtott képen
   sarok:    0.03,                   // ekkora különbség a sarkok közt már háttérátmenet
   sotetresz: 0.02,                  // ennyi majdnem fekete rész alatt van hely az erősebb kontrasztnak
   zajhatar: 0.003,                  // utolsó zajszűrés: efölött a közepes a javaslat
   zold:     [ 0.50, 1.00 ],         // SCNR mértéke
   szin:     [ 0.58, 0.68, 0.80 ],         // telítettség: a görbe közepe (0,50) ide emelkedik
   // SPCC: szűrők neve a PixInsight szűrő-adatbázisában (R, G, B)
   spccSzurok: [ "Sony Color Sensor R-UVIRcut", "Sony Color Sensor G-UVIRcut", "Sony Color Sensor B-UVIRcut" ],
   spccSNR:  [ 40, 10, 0 ],          // SPCC: ha kevés a csillag, egyre kisebb jel-zaj küszöbbel újrapróbálja
   spccSzoras: 0.5,                  // SPCC: ennél nagyobb szórású illesztést nem fogad el
   spccJo:   0.15,                   // ekkora szórásig a szélessávú illesztés is jó
   egyenetlen: 0.08,                 // nyújtott kép: ekkora különbség a sarkok közt már egyenetlen háttér
   szinfolt: 0.05,                   // ekkora zöldes vagy lilás rész már zavaró
   foltos:   0.05,                   // színfoltok a háttérben, a háttér fényességéhez képest: efölött a por kiemelése és az erősebb telítés foltossá teszi a képet
   fenyesmag: 0.65,                  // ennél fényesebb nagy folt a nyújtás után már kifakul
   elszin:   [ 0.80, 0.70 ],         // elszíneződés kivétele: SCNR mértéke a zöldre és a lilára
   hattertelites: [ 0.50, 0.25, 0.05 ],   // háttér maszkkal: ennyi részére csökken a háttér színessége
   maszk:    [ 1.5, 5 ],             // a maszk a háttérzaj ennyiszeresénél kezdődik, illetve teljes
   maszkSimit: [ 5, 10 ],            // a maszk elmosása (StdDev) a küszöb előtt és után
   gyengezold: [ 0.003, 0.04 ],      // ennyivel zöldebb mező már zöldes; a kép ekkora részétől a lilával együtt a zöldet is ki kell venni
   szinmaszk: { simit: [ 0.009, 0.006 ], hatar: [ 0.016, 0.042 ], marad: [ 0.50, 0.20 ] },   // színesség szerinti maszk: simítás a kép méretéhez képest; ennél gyengébb szín folt, ennél erősebb valódi szín; a folt színéből ennyi marad
   magasmaszk: [ 0.07, 0.15 ],       // háttér maszkkal, magasabb küszöb: a háttérnél ennyivel fényesebb résznél kezd védeni, illetve véd teljesen
   kozepfolt: [ 0.02, 0.005 ],       // ekkora csatornaeltéréstől színes egy mező a háttérben; a kép ekkora részétől zavaró
   kicsi:    0.06,                   // ennél kisebb részt foglal el a kis célpont, például egy galaxis
   fenykor:  [ 0.035, 0.6 ],         // ekkora derengés a kis célpont körül már zavaró; a második kivonásnak legalább ennyi részére kell csökkentenie
   porfolt:  0.03,                   // kis célpontnál már ekkora színfoltosság ellen szól az erős porkiemelésnek
   halvanyrozsa: [ 0.012, 0.01 ],    // ennyi rózsaszín többlettől rózsaszín egy fényes képpont; a fényes rész ekkora hányadától van mit védeni
   szellila:  [ 0.002, 0.6 ],        // a képszélek átlagos lilasága efölött zavaró; egy másik változat akkor jobb, ha legalább ennyi részére csökkenti
   vilagossarok: 0.03,               // a legvilágosabb sarok ennyivel lehet fényesebb a széleknél; efölött kézi DBE-t is érdemes futtatni
   vorosfolt: [ 0.03, 0.04 ],        // ekkora többlettől vörös egy mező; a kép ekkora részétől vörös köd van rajta
   valodilila: [ 0.008, 0.10, 0.80 ],   // ekkora többlettől valóban lila egy mező (a vörös és a kék is erősebb a zöldnél); a kép ekkora részétől zavaró; a kivétel mértéke
   hatterpont: {                     // a háttér mintapontjainak keresése
      csillag: 4.5,                  // ekkora csúcstól csillag van a foltban (a folt szórásának többszöröse)
      felso:   0.05,                 // a sima felület fölötti pontok súlya; kis érték: az alsó burkolót követi
      hatar:   { auto: 2.5, galaxis: 3, halmaz: 3, kod: 2.5, kitolt: 2 },   // ennyivel lehet egy háttérpont a felület fölött
      also:    -2.5,                 // ennél sötétebb folt porsáv lehet
      sarok:   25,                   // ennél fényesebb sarokban köd van
      mag:     8,                    // ennél fényesebb mezők alkotják a galaxist
      kar:     2,                    // a galaxis méretének ennyiszerese marad ki körülötte, hogy a külső karokra ne kerüljön pont
      gyuru:   0.3,                  // eddig tart a csillaghalmaz derengése (a háttér szórásának többszöröse)
      szel:    6,                    // ennél fényesebb szélső szakaszban köd van
      eleg:    45,                   // ennél kevesebb talált foltnál engedékenyebb
      blokk:   7,                    // ennyi részre osztja a képet, részenként legfeljebb egy pont
      surubb:  10,                   // ugyanez kis célpontnál, ahol szinte az egész kép háttér
      legalabb: 8                    // ennyi pont kell a DBE-hez
   },
   zoldhatter: [ 0.003, 0.15 ],      // ennyi többlettől zöldes egy háttérpont; a pontok ekkora részétől zöldes a háttér
   halofeny: { racs: [ 48, 32 ], kuszob: 0.10, legalabb: 8, legfeljebb: 0.5, jel: 0.02, marad: 0.85, eros: 0.06 },   // a célpont körüli halvány fény: mérőrács, ennyivel fényesebb a célpont a háttérnél, legkevesebb és legnagyobb terület, legkisebb mérhető jel, ennyi maradjon meg belőle, e fölötti ingadozás már erős átmenet
   dbe:      { simitas: 0.25, kicsi: 0.05, szin: 1.5, tures: [ 1.3, 0.012 ] },   // simítás ködnél és kis célpontnál; a színeltérés súlya; ennyivel lehet rosszabb a legjobbnál egy kíméletesebb változat
   hatterfolt: 0.004,                // ekkora színeltéréstől zavaró a háttér foltossága
   kitolt:   0.35,                   // a célpont ennyi részt tölt ki: alig van valódi háttér
   derenges: 0.16,                   // a kép ekkora részén van halvány átmenet: ez por vagy halvány köd is lehet
   lilamaszk: [ 0.08, 0.20 ],        // lila kivétele: a háttérnél ennyivel fényesebb rész már kezd védett lenni, illetve teljesen az
   gyengelila: [ 0.008, 0.03, 0.05, 0.0005 ],   // ekkora zöldhiánytól lilás egy mező; a kép ekkora részétől zavaró; ekkora fényes résztől kell az egész képről kivenni; ekkora rózsaszíntől van mit védeni
   lilacsillag: 0.05,                // a csillagpontok ekkora lilás része alatt az erős csillagszín is jó
   csillaglila: 1.00,                // csillagszínek: a lila kivételének mértéke (SCNR az invertált csillagképen)
   csillagszin: [ 0.62, 0.74 ],      // csillagok telítettsége: a görbe közepe (0,50) ide emelkedik
   dualband: 7,                      // kétsávos szűrő sávszélessége nanométerben
   csillag:  [ 25, 10, 5, 2.5 ]      // nagyobb szám = visszafogottabb csillagok
};

// ---------------------------------------------------------------------------
// ABLAKOK
// ---------------------------------------------------------------------------

var hkWindows = [];   // a script saját, rejtett ablakai

function hkExecute( P, win )
{
   win.mainView.beginProcess( UndoFlag.NoSwapFile );
   let ok, start = Date.now();
   try
   {
      ok = P.executeOn( win.mainView, false );
   }
   finally
   {
      win.mainView.endProcess();
      hkTime.run += Date.now() - start;
   }
   if ( ok === false )
      throw new Error( L( "Egy PixInsight-folyamat nem futott le. A részletek a konzolon olvashatók.", "A PixInsight process did not complete. See the console for details." ) );
}

function hkSet( P, values )
{
   // Csak azt állítja be, amit a telepített verzió ismer.
   for ( let key in values )
      if ( P[key] !== undefined )
         P[key] = values[key];
      else
         console.warningln( "** " + L( "Ismeretlen paraméter, kihagyva: %1", "Unknown parameter, skipped: %1", key ) );
   return P;
}

// Az új BlurXTerminator-példány bekapcsolt Hold/bolygó móddal is indulhat, és az
// felülírja a csillag- és PSF-beállításokat. Mélyég-képnél ezt mindig kikapcsoljuk.
// A paraméter nevét magából a folyamatból olvassuk ki, mert verziónként eltérhet.
function hkPlanetaryKeys( P )
{
   let keys = {};
   let note = k => {
      if ( /lunar|planet/i.test( k ) && P[k] !== undefined && typeof P[k] != "function" )
         keys[k] = true;
   };
   for ( let k in P )
      note( k );
   for ( let o = P; o && o !== Object.prototype; o = Object.getPrototypeOf( o ) )
      Object.getOwnPropertyNames( o ).forEach( k => { if ( /lunar|planet/i.test( k ) ) note( k ); } );
   let source = hkSource( P );
   for ( let m of source.matchAll( /\.\s*(\w*(?:lunar|planet)\w*)\s*=/gi ) )
      note( m[1] );
   return Object.keys( keys );
}

function hkSource( P )
{
   try
   {
      return String( P.toSource() );
   }
   catch ( e )
   {
      return "";
   }
}

function hkBlurX( b )
{
   let P = new BlurXTerminator;
   let keys = hkPlanetaryKeys( P );
   for ( let k of keys )
      P[k] = false;   // először ezt, mert letilthatja a többi beállítást
   for ( let k of [ "correct_first", "nonstellar_then_stellar", "lum_only" ] )
      if ( P[k] !== undefined )
         P[k] = false;
   hkSet( P, {
      correct_only: b.correct_only,
      sharpen_stars: b.stars,
      adjust_star_halos: 0,
      auto_nonstellar_psf: true,
      sharpen_nonstellar: b.nonstellar
   } );
   for ( let k of keys )
      if ( P[k] )
         throw new Error( L( "A BlurXTerminator Hold/bolygó módját nem sikerült kikapcsolni.", "Could not turn off the Lunar/Planetary mode of BlurXTerminator." ) );
   if ( P.auto_nonstellar_psf === false )
      throw new Error( L( "A BlurXTerminator automatikus PSF beállítását nem sikerült bekapcsolni.", "Could not turn on the Automatic PSF option of BlurXTerminator." ) );
   console.writeln( "  " + ( keys.length ? L( "Hold/bolygó mód: kikapcsolva (%1)", "Lunar/Planetary mode: off (%1)", keys.join( ", " ) )
                                         : L( "Hold/bolygó mód: nem találtam ilyen paramétert", "Lunar/Planetary mode: no such parameter found" ) ) );
   if ( keys.length == 0 && P.ml_version !== undefined )
   {
      // Az új RC Astro csomagban van ilyen mód: inkább álljunk meg, mint hogy
      // észrevétlenül Hold-beállítással fusson.
      console.warningln( String( L( "** A BlurXTerminator paraméterei:", "** BlurXTerminator parameters:" ) ) );
      console.writeln( hkSource( P ) );
      throw new Error( L( "Nem találom a BlurXTerminator Hold/bolygó módjának kapcsolóját. A paraméterlista a konzolon van, azt küldd el.", "Cannot find the switch for the Lunar/Planetary mode of BlurXTerminator. The parameter list is on the console; please report it." ) );
   }
   return P;
}

// Az asztrometriai megoldás másolása nagyon lassú lehet, ezért a munkapéldányok nem kapják meg.
// A FITS-kulcsszavakat sem: a visszaírásuk a végén lefagyaszthatja a PixInsightot.
function hkClone( src, id )
{
   let start = Date.now(), img = src.mainView.image;
   let win = new ImageWindow( img.width, img.height, 3, 32, true, true, id );
   hkWindows.push( win );
   win.mainView.beginProcess( UndoFlag.NoSwapFile );
   win.mainView.image.assign( img );
   win.mainView.endProcess();
   hkTime.copy += Date.now() - start;
   return win;
}

function hkClose( win )
{
   if ( !win )
      return;
   let i = hkWindows.indexOf( win );
   if ( i < 0 )
      return;   // nem a miénk, vagy már be van zárva
   hkWindows.splice( i, 1 );
   win.forceClose();
}

function hkCrop( win, left, top, right, bottom )
{
   let P = new Crop;
   P.leftMargin = -left;
   P.topMargin = -top;
   P.rightMargin = -right;
   P.bottomMargin = -bottom;
   P.mode = Crop.AbsolutePixels;
   P.noGUIMessages = true;
   hkExecute( P, win );
}

function hkPixelMath( win, expression )
{
   let P = new PixelMath;
   P.expression = expression;
   P.useSingleExpression = true;
   P.createNewImage = false;
   P.rescale = false;
   P.truncate = true;
   P.truncateLower = 0;
   P.truncateUpper = 1;
   hkExecute( P, win );
}

// ---------------------------------------------------------------------------
// MÉRÉS - ebből születnek a javaslatok
// ---------------------------------------------------------------------------

function hkQuantile( sorted, q )
{
   if ( sorted.length == 0 )
      return 0;
   return sorted[ Math.min( sorted.length - 1, Math.max( 0, Math.floor( q*sorted.length ) ) ) ];
}

function hkSort( a )
{
   return a.sort( ( x, y ) => x - y );
}

// Mérés a három csatorna átlagán, a csatornák háttérszintje külön is megvan.
// Mire megy el az idő (ezredmásodperc)?
var hkTime = { run: 0, measure: 0, copy: 0 };

// A képpontonkénti image.sample hívás lassú, ezért soronként olvas, és az utolsó sorokat megjegyzi.
// Ha ez az adott képnél nem megy, marad az eredeti kép.
function hkReader( image )
{
   if ( image.hkRows || image.getSamples === undefined )
      return image;
   let W = image.width, C = image.numberOfChannels, rows = [], order = [];
   let read = ( y, k ) => {
      let row = new Float32Array( W );
      image.getSamples( row, new Rect( 0, y, W, y + 1 ), k );
      return row;
   };
   try
   {
      let y = image.height >> 1, row = read( y, 0 );
      for ( let i = 1; i < 6; ++i )
      {
         let x = Math.floor( W*i/6 );
         if ( !( Math.abs( row[x] - image.sample( x, y, 0 ) ) < 1.0e-6 ) )
            return image;
      }
   }
   catch ( e )
   {
      return image;
   }
   return { hkRows: true, width: W, height: image.height, numberOfChannels: C,
            sample: ( x, y, k ) => {
               let key = y*C + k, row = rows[key];
               if ( row === undefined )
               {
                  row = rows[key] = read( y, k );
                  order.push( key );
                  if ( order.length > 256 )
                     delete rows[order.shift()];
               }
               return row[x];
            } };
}

function hkMeasure( image )
{
   let start = Date.now();
   try
   {
      return hkMeasureImage( hkReader( image ) );
   }
   finally
   {
      hkTime.measure += Date.now() - start;
   }
}

function hkMeasureImage( image )
{
   let C = image.numberOfChannels == 1 ? [ 0 ] : [ 0, 1, 2 ];
   let W = image.width, H = image.height;
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/60000 ) ) );
   let N = 8;   // 8x8 mezős rács
   let cells = [];
   for ( let i = 0; i < N*N; ++i )
      cells.push( [] );
   let all = [], pairs = [], ch = C.map( () => [] ), G = 16, tiles = [], zeros = 0;
   for ( let i = 0; i < G*G; ++i )
      tiles.push( C.map( () => [] ) );
   let mean = ( x, y ) => C.reduce( ( s, k ) => s + image.sample( x, y, k ), 0 )/C.length;
   for ( let y = Math.floor( step/2 ); y < H; y += step )
      for ( let x = Math.floor( step/2 ); x < W - 4; x += step )
      {
         let c = C.map( k => image.sample( x, y, k ) );
         if ( Math.min.apply( null, c ) <= 0 )
            ++zeros;
         let v = c.reduce( ( s, q ) => s + q, 0 )/C.length;
         let d = Math.abs( v - mean( x + 4, y ) );
         for ( let k of C )
            ch[k].push( c[k] );
         let tile = tiles[ Math.floor( y*G/H )*G + Math.floor( x*G/W ) ];
         for ( let k of C )
            tile[k].push( c[k] );
         all.push( v );
         pairs.push( [ v, d ] );
         cells[ Math.floor( y*N/H )*N + Math.floor( x*N/W ) ].push( v );
      }
   hkSort( all );
   let med = hkQuantile( all, 0.5 );
   // Zaj: szomszédos pixelek eltérése a kép sötétebbik felében.
   let dark = hkSort( pairs.filter( p => p[0] <= med ).map( p => p[1] ) );
   let noise = Math.max( 1.0e-9, 1.4826*hkQuantile( dark, 0.5 )/Math.SQRT2 );
   let channels = ch.map( c => hkQuantile( hkSort( c ), 0.5 ) );
   // Mezőnkénti mediánok, így a zaj nem számít színnek.
   let grids = C.map( k => tiles.map( t => hkQuantile( hkSort( t[k] ), 0.5 ) ) );
   let part = test => C.length == 1 ? 0 : tiles.filter( ( t, i ) => test( i ) ).length/tiles.length;
   // Zöldes mezők aránya semleges háttérhez képest.
   let green = part( i => {
      let v = C.map( k => grids[k][i] - channels[k] );
      return v[1] - Math.max( v[0], v[2] ) > 0.5*noise;
   } );
   // Lilás vagy tiszta kék mezők aránya: a zöld elmarad a vörös és a kék átlagától.
   let magenta = part( i => ( grids[0][i] + grids[2][i] )/2 - grids[1][i] > 0.03 );
   return {
      med: med,
      mad: 1.4826*hkQuantile( hkSort( all.map( v => Math.abs( v - med ) ) ), 0.5 ),
      channels: channels,
      back: C.length == 3 && hkPointsFit( image ) ? hkPointColor( image ) : null,   // a háttér színe a mintapontokban
      green: green,
      magenta: magenta,
      grids: grids,
      p001: hkQuantile( all, 0.001 ),
      p99: hkQuantile( all, 0.99 ),
      p05: hkQuantile( all, 0.05 ),
      p95: hkQuantile( all, 0.95 ),
      p995: hkQuantile( all, 0.995 ),
      noise: noise,
      zero: zeros/pairs.length,
      grid: cells.map( c => hkQuantile( hkSort( c ), 0.5 ) ),
      N: N
   };
}

// Mennyire írja le egy ferde sík a háttér egyenetlenségét?
function hkGradient( M )
{
   let N = M.N, n = N*N, mean = 0;
   for ( let v of M.grid )
      mean += v/n;
   let sx = 0, sy = 0, sxx = 0, tot = 0, c = ( N - 1 )/2;
   for ( let i = 0; i < n; ++i )
   {
      let x = i % N - c, y = Math.floor( i/N ) - c, v = M.grid[i] - mean;
      sx += x*v;
      sy += y*v;
      sxx += x*x;
      tot += v*v;
   }
   let a = sx/sxx, b = sy/sxx;
   return {
      r2: ( tot > 0 ) ? ( a*a + b*b )*sxx/tot : 0,
      amplitude: ( Math.abs( a ) + Math.abs( b ) )*( N - 1 )/M.noise
   };
}

function hkBrightestCell( M )
{
   // A legszélső mezők kimaradnak.
   let best = -1, bx = 3, by = 3;
   for ( let y = 1; y < M.N - 1; ++y )
      for ( let x = 1; x < M.N - 1; ++x )
         if ( M.grid[ y*M.N + x ] > best )
         {
            best = M.grid[ y*M.N + x ];
            bx = x;
            by = y;
         }
   return { x: ( bx + 0.5 )/M.N, y: ( by + 0.5 )/M.N };
}

// Fekete sáv szélessége a kép szélén (illesztés, dither nyoma), százalékban.
function hkBlackBorder( image )
{
   let W = image.width, H = image.height;
   let worst = 0;
   let test = ( at, length, size ) => {
      let limit = Math.floor( size*0.05 );
      let last = -1;
      for ( let d = 0; d < limit; ++d )
      {
         let zeros = 0, n = 0;
         for ( let t = 0; t < length; t += Math.max( 1, Math.floor( length/200 ) ) )
         {
            ++n;
            if ( at( t, d ) <= 0 )
               ++zeros;
         }
         if ( zeros > 0.02*n )
            last = d;
      }
      worst = Math.max( worst, 100*( last + 1 )/size );
   };
   test( ( t, d ) => image.sample( d, t, 1 ),         H, W );
   test( ( t, d ) => image.sample( W - 1 - d, t, 1 ), H, W );
   test( ( t, d ) => image.sample( t, d, 1 ),         W, H );
   test( ( t, d ) => image.sample( t, H - 1 - d, 1 ), W, H );
   return worst;
}

// ---------------------------------------------------------------------------
// HÁTTÉRPONTOK
// ---------------------------------------------------------------------------

// Mi van a képen? Az indító ablakban adható meg; "auto": a script dönti el a mérésekből.
var HK_TARGETS = [
   { id: "auto",    nev: L( "Nem adom meg, döntsön a script", "Not specified, let the script decide" ) },
   { id: "galaxis", nev: L( "Galaxis vagy más kis célpont", "Galaxy or another small target" ) },
   { id: "halmaz",  nev: L( "Csillaghalmaz", "Star cluster" ) },
   { id: "kod",     nev: L( "Köd, körülötte sötét háttérrel", "Nebula with dark background around it" ) },
   { id: "kitolt",  nev: L( "Köd vagy por, amely kitölti a képet", "Nebula or dust that fills the frame" ) }
];
var hkTarget = "auto";

// A háttér mintapontjai a kép arányában, és a kép mérete, amelyhez tartoznak. null: nincsenek.
// pont: ezekre illeszkedik a DBE; proba: csak az ellenőrzéshez, a DBE ezeket nem látja.
var hkPoints = null;

function hkTargetName( id )
{
   return HK_TARGETS[Math.max( 0, HK_TARGETS.findIndex( t => t.id == id ) )].nev;
}

// Kis célpont-e? A megadott típus dönt; ha nincs, a mérés.
function hkSmallTarget( M )
{
   return hkTarget == "galaxis" || hkTarget == "halmaz" || hkTarget == "auto" && hkGlow( M ).kicsi;
}

function hkPointRadius( W, H )
{
   return Math.min( 30, Math.max( 6, Math.round( Math.min( W, H )/110 ) ) );
}

// Egy mintafolt: csatornánkénti medián, fényesség, és hogy van-e benne csillag.
function hkPatch( image, x, y, R, fine )
{
   let C = image.numberOfChannels == 1 ? [ 0 ] : [ 0, 1, 2 ], W = image.width, H = image.height, s = Math.max( 1, Math.floor( R/( fine ? 10 : 5 ) ) );
   let c = C.map( () => [] ), l = [];
   for ( let b = Math.max( 0, y - R ); b <= Math.min( H - 1, y + R ); b += s )
      for ( let a = Math.max( 0, x - R ); a <= Math.min( W - 1, x + R ); a += s )
      {
         let v = C.map( k => image.sample( a, b, k ) );
         C.forEach( k => c[k].push( v[k] ) );
         l.push( v.reduce( ( p, q ) => p + q, 0 )/C.length );
      }
   let med = hkQuantile( hkSort( l ), 0.5 ), mad = 1.4826*hkQuantile( hkSort( l.map( v => Math.abs( v - med ) ) ), 0.5 );
   return { c: c.map( q => hkQuantile( hkSort( q ), 0.5 ) ), feny: med, szoras: mad, csucs: hkQuantile( l, 0.96 ) - med };
}

// Súlyozott legkisebb négyzetek: a = a tényezők.
function hkFit( rows, values, weights )
{
   let n = rows[0].length, A = [];
   for ( let i = 0; i < n; ++i )
   {
      A.push( [] );
      for ( let j = 0; j <= n; ++j )
         A[i].push( 0 );
      A[i][i] = 1.0e-9;
   }
   rows.forEach( ( r, k ) => {
      for ( let i = 0; i < n; ++i )
      {
         for ( let j = 0; j < n; ++j )
            A[i][j] += weights[k]*r[i]*r[j];
         A[i][n] += weights[k]*r[i]*values[k];
      }
   } );
   for ( let i = 0; i < n; ++i )
   {
      let p = i;
      for ( let j = i + 1; j < n; ++j )
         if ( Math.abs( A[j][i] ) > Math.abs( A[p][i] ) )
            p = j;
      [ A[i], A[p] ] = [ A[p], A[i] ];
      for ( let j = 0; j < n; ++j )
         if ( j != i && A[i][i] != 0 )
         {
            let f = A[j][i]/A[i][i];
            for ( let k = i; k <= n; ++k )
               A[j][k] -= f*A[i][k];
         }
   }
   return A.map( ( r, i ) => r[i] != 0 ? r[n]/r[i] : 0 );
}

// Hol van valódi háttér? Sűrű rácson keres csillagmentes foltokat, majd sima felületet illeszt az aljukra:
// ami jóval fölötte van, az köd. A felület a sarkok felé meredeken is emelkedhet.
// Több csatornánál csak az a hely háttér, ahol egyiken sincs köd.
// A csillaghalmaz derengése sokkal messzebbre ér, mint ameddig szemmel látszik. Addig tágítja a kört, amíg a gyűrűben
// a fényesség már nem emelkedik ki a háttérből. Nagy, ködös halmaznál (például M45) nem nyúl a pontokhoz.
function hkClusterMargin( cells, W, H, size )
{
   let core = cells.filter( c => c.d > HK.hatterpont.mag );
   if ( core.length < 2 || core.length > 0.12*cells.length )
      return;
   while ( core.length )
   {
      let group = [ core.pop() ];
      for ( let k = 0; k < group.length; ++k )
         core = core.filter( c => Math.hypot( c.x - group[k].x, c.y - group[k].y ) > 1.6*size || !group.push( c ) );
      if ( group.length < 2 )
         continue;
      let x = group.reduce( ( a, c ) => a + c.x, 0 )/group.length, y = group.reduce( ( a, c ) => a + c.y, 0 )/group.length;
      let far = c => Math.hypot( c.x - x, c.y - y ), radius = Math.max( ...group.map( far ) ) + size, most = 0.25*Math.min( W, H );
      let level = list => hkQuantile( hkSort( list.map( c => c.d ) ), 0.5 ), outer = cells.filter( c => far( c ) >= most && far( c ) < 1.6*most );
      if ( outer.length < 10 )
         continue;
      // A felület a derengés egy részét is követi, ezért a távolabbi gyűrűhöz képest számít az emelkedés.
      for ( let rest = level( outer ); radius < most; radius += 0.5*size )
      {
         let ring = cells.filter( c => far( c ) >= radius && far( c ) < radius + 1.5*size );
         if ( ring.length > 5 && level( ring ) - rest < HK.hatterpont.gyuru )
            break;
      }
      for ( let c of cells )
         if ( far( c ) < Math.min( radius, most ) )
            c.d = c.e = Math.max( c.d, 1000 );
   }
}

// Hol van valódi háttér? Sűrű rácson keres csillagmentes foltokat, majd sima felületet illeszt az aljukra:
// ami jóval fölötte van, az köd. A felület a sarkok felé meredeken is emelkedhet.
function hkFindBackground( image, target )
{
   image = hkReader( image );
   let W = image.width, H = image.height, R = hkPointRadius( W, H ), nx = Math.round( 24*Math.sqrt( W/H ) ), ny = Math.round( 24*Math.sqrt( H/W ) );
   let edge = Math.ceil( 1.5*R ) + 2, cells = [];
   let limit = ( v, size ) => Math.round( Math.min( size - 1 - edge, Math.max( edge, v ) ) );
   for ( let b = 0; b < ny; ++b )
      for ( let a = 0; a < nx; ++a )
      {
         let best = null;
         for ( let [ u, v ] of [ [ 0.5, 0.5 ], [ 0.25, 0.25 ], [ 0.75, 0.25 ], [ 0.25, 0.75 ], [ 0.75, 0.75 ] ] )
         {
            let x = limit( ( a + u )*W/nx, W ), y = limit( ( b + v )*H/ny, H ), p = hkPatch( image, x, y, R );
            let clean = p.csucs/Math.max( p.szoras, 1.0e-9 );
            if ( clean < HK.hatterpont.csillag && ( !best || clean < best.clean ) )
               best = { x: x, y: y, a: a, b: b, clean: clean, v: p.feny };
         }
         if ( best )
            cells.push( best );
      }
   if ( cells.length < 20 )
      return { pont: [], proba: [], w: W, h: H };
   let rows = cells.map( c => {
      let x = 2*c.x/W - 1, y = 2*c.y/H - 1, r = ( x*x + y*y )/2;
      return [ 1, x, y, x*x, x*y, y*y, r*r*r, r*r*r*r*r*r ];
   } );
   let small = target == "galaxis" || target == "halmaz", values = cells.map( c => c.v ), weights = values.map( () => 1 ), rest = null, spread = 0;
   for ( let k = 0; k < 60; ++k )
   {
      let f = hkFit( rows, values, weights );
      rest = rows.map( ( r, i ) => values[i] - r.reduce( ( s, q, j ) => s + q*f[j], 0 ) );
      // Ködnél az alsó burkolót keresi: a felület alatti pontok súlya sokkal nagyobb. Kis célpontnál szinte az egész kép
      // háttér, ezért a felület középen megy, és a célpont körüli derengést is átmenetnek veszi; csak a célpont lóg ki.
      let low = hkSort( rest.filter( d => small || d < 0 ).map( Math.abs ) );
      spread = Math.max( 1.0e-9, 1.4826*hkQuantile( low, 0.5 ) );
      weights = rest.map( d => small ? 1/( 1 + d*d/( 4*spread*spread ) ) : d > 0 ? HK.hatterpont.felso/( 1 + d/spread ) : 1 );
   }
   let high = HK.hatterpont.hatar[target] || HK.hatterpont.hatar.auto;
   // d: eltérés a felülettől a háttér saját szórásában; e: ugyanez, de a nagyon sima háttér nem teszi túl szigorúvá.
   let order = hkSort( values.slice() ), floor = Math.max( spread, 0.05*( hkQuantile( order, 0.95 ) - hkQuantile( order, 0.05 ) ) );
   cells.forEach( ( c, i ) => {
      c.d = rest[i]/spread;
      c.e = rest[i]/floor;
   } );
   // A kis célpont körül is hagy helyet, hogy a halvány külső részekre ne kerüljön pont.
   if ( target == "halmaz" )
      hkClusterMargin( cells, W, H, W/nx );
   if ( target == "galaxis" )
   {
      let core = cells.filter( c => c.d > HK.hatterpont.mag );
      // Összefüggő fényes csoportok: a nagyobb galaxis körül szélesebb sáv marad ki, mert a külső karjai is messzebb érnek.
      while ( core.length )
      {
         let group = [ core.pop() ];
         for ( let k = 0; k < group.length; ++k )
            core = core.filter( c => Math.hypot( c.x - group[k].x, c.y - group[k].y ) > 1.6*W/nx || !group.push( c ) );
         let size = Math.sqrt( group.length/Math.PI )*W/nx;
         let margin = Math.max( 2.2*W/nx, Math.min( HK.hatterpont.kar*size, 0.16*Math.min( W, H ) ) );
         if ( group.length > 1 )
            for ( let c of cells )
               if ( group.some( p => Math.hypot( p.x - c.x, p.y - c.y ) < margin ) )
                  c.d = c.e = Math.max( c.d, 1000 );
      }
   }
   // Ha kevés a pont, kicsit engedékenyebb. A felület alatti sötét foltok porsávok lehetnek, azok sem kellenek.
   // Kis célpontnál a sötét folt nem porsáv, hanem a háttér hibája (például a flaté), ezért oda is kell pont.
   let bottom = small ? -1000 : HK.hatterpont.also, pass = limit => cells.filter( c => c.d < limit && c.d > bottom ), good = pass( high );
   for ( let k = 0; k < 4 && good.length < HK.hatterpont.eleg; ++k )
      good = pass( high *= 1.25 );
   // Blokkonként egy pont a DBE-nek: a középső, nem a legsötétebb, mert az porsáv is lehet. A többi ellenőriz.
   let B = small ? HK.hatterpont.surubb : HK.hatterpont.blokk, blocks = {}, fit = [], test = [];
   for ( let c of good )
   {
      let key = Math.floor( c.a*B/nx ) + ":" + Math.floor( c.b*B/ny );
      ( blocks[key] = blocks[key] || [] ).push( c );
   }
   let far = ( list, c, d ) => list.every( p => Math.hypot( p.x - c.x, p.y - c.y ) > d ), gap = 0.5*Math.min( W, H )/B;
   // A sarkok mindig kellenek, mert pontok nélkül a modell ott csak találgat. Csak a nagyon fényes sarok marad ki: abban köd van.
   for ( let [ u, v ] of [ [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ 1, 1 ] ] )
   {
      let near = cells.filter( c => Math.abs( c.x/W - u ) < 0.10 && Math.abs( c.y/H - v ) < 0.10 && c.e < HK.hatterpont.sarok ).sort( ( p, r ) => p.v - r.v );
      for ( let c of near )
         if ( fit.length < 8 && far( fit, c, 0.05*Math.min( W, H ) ) && fit.filter( p => Math.abs( p.x/W - u ) < 0.10 && Math.abs( p.y/H - v ) < 0.10 ).length < 2 )
            fit.push( c );
   }
   // A szélek mentén se maradjon nagy hézag: oldalanként három szakasz, mindegyikbe kerül egy pont, ha ott nincs fényes köd.
   for ( let side = 0; side < 4; ++side )
      for ( let k = 0; k < 3; ++k )
      {
         let inside = c => {
            let u = c.x/W, v = c.y/H, across = [ u, 1 - u, v, 1 - v ][side], along = side < 2 ? v : u;
            return across < 0.08 && along > 0.14 + 0.24*k && along <= 0.14 + 0.24*( k + 1 );
         };
         let near = cells.filter( c => inside( c ) && c.e < HK.hatterpont.szel && c.e > bottom ).sort( ( p, r ) => p.d - r.d );
         if ( near.length && !fit.some( inside ) )
            fit.push( near[Math.floor( ( near.length - 1 )/2 )] );
      }
   for ( let key in blocks )
   {
      let q = blocks[key].sort( ( p, r ) => p.d - r.d ), order = q.slice().sort( ( p, r ) => Math.abs( q.indexOf( p ) - ( q.length - 1 )/2 ) - Math.abs( q.indexOf( r ) - ( q.length - 1 )/2 ) );
      let mid = order.find( c => far( fit, c, gap ) );
      if ( mid )
         fit.push( mid );
      let other = order.find( c => far( fit, c, 0.3*gap ) && far( test, c, gap ) );
      if ( other )
         test.push( other );
   }
   // Kis célpontnál ne maradjon fedetlen terület: a legtávolabbi jó folt is kap pontot, amíg van nagy hézag.
   // Az ellenőrző pontokra ugyanez igaz, különben a hiba rejtve maradna.
   if ( small )
      for ( let list of [ fit, test ] )
         for ( let k = 0; k < 60; ++k )
         {
            let hole = null, size = 0;
            for ( let c of good )
            {
               if ( list === test && !far( fit, c, 1 ) )
                  continue;
               let d = list.reduce( ( m, p ) => Math.min( m, Math.hypot( p.x - c.x, p.y - c.y ) ), 1.0e9 );
               if ( d > size )
               {
                  size = d;
                  hole = c;
               }
            }
            if ( hole == null || size < ( list === fit ? 0.06 : 0.09 )*Math.min( W, H ) )
               break;
            list.push( hole );
         }
   let out = c => ( { x: c.x/W, y: c.y/H } );
   return { pont: fit.map( out ), proba: test.map( out ), w: W, h: H };
}

// A pontok csak ahhoz a képmérethez érvényesek, amelyen készültek.
function hkPointsFit( image )
{
   return hkPoints != null && hkPoints.w == image.width && hkPoints.h == image.height && hkPoints.pont.length >= HK.hatterpont.legalabb;
}

// Sűrűbben méri a foltot, mint a pontok keresése, hogy zajos képen se a zaj döntsön.
function hkPointValues( image, list, quick )
{
   let R = hkPointRadius( image.width, image.height );
   return list.map( p => hkPatch( image, Math.round( p.x*image.width ), Math.round( p.y*image.height ), R, !quick ).c );
}

// A háttér színe a mintapontokban, csatornánként.
function hkPointColor( image )
{
   let v = hkPointValues( image, hkPoints.pont, true );   // minden mérésnél lefut, ide elég a ritkább minta
   return v[0].map( ( q, k ) => hkQuantile( hkSort( v.map( c => c[k] ) ), 0.5 ) );
}

// Mennyire egyenletes a háttér? Az ellenőrző pontokon mér, amelyeket a DBE nem látott.
// feny, szin: a pontok szórása a megjelenítés fényességében; a zöld-lila és a sárga-kék irány közül a rosszabb.
function hkPointSpread( image, M )
{
   let list = hkPoints.proba.length >= HK.hatterpont.legalabb ? hkPoints.proba : hkPoints.pont;
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   let back = M.back || hkBackColor( M ), mean = back.reduce( ( a, b ) => a + b, 0 )/back.length;
   let v = hkPointValues( hkReader( image ), list ).map( c => c.map( ( q, k ) => Math.mtf( m, Math.min( 1, Math.max( 0, ( q - back[k] + mean - c0 )/( 1 - c0 ) ) ) ) ) );
   let range = a => {
      hkSort( a );
      return hkQuantile( a, 0.95 ) - hkQuantile( a, 0.05 );
   };
   return { feny: range( v.map( c => c.reduce( ( a, b ) => a + b, 0 )/c.length ) ),
            szin: v[0].length < 3 ? 0 : Math.max( range( v.map( c => c[1] - ( c[0] + c[2] )/2 ) ), range( v.map( c => c[0] - c[2] ) )/2 ) };
}

// Mennyi marad meg a célpont körüli halvány fényből az egyes változatokon? 1: mind, 0: semmi, negatív: sötét gyűrű lett belőle.
// A célpont az első (változatlan) képen a háttérnél jóval fényesebb, összefüggő rész. null: nincs ilyen.
function hkHaloKept( images )
{
   return hkHaloGrid( images, 1 ) || hkHaloGrid( images, 2 );
}

// fine: kis célpontnál ennyiszer finomabb a rács.
function hkHaloGrid( images, fine )
{
   let D = HK.halofeny, M = hkMeasure( images[0] ), c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   let X = fine*D.racs[0], Y = fine*D.racs[1], R = Math.max( 2, Math.floor( 0.4*images[0].width/X ) ), middle = a => hkQuantile( hkSort( a ), 0.5 );
   let grids = images.map( v => {
      let q = hkReader( v ), g = [];
      for ( let j = 0; j < Y; ++j )
         for ( let i = 0; i < X; ++i )
            g.push( Math.mtf( m, Math.min( 1, Math.max( 0, ( hkPatch( q, Math.floor( ( i + 0.5 )*q.width/X ), Math.floor( ( j + 0.5 )*q.height/Y ), R ).feny - c0 )/( 1 - c0 ) ) ) ) );
      return g;
   } );
   let back = middle( grids[0].slice() ), seen = new Set, core = [];
   for ( let s = 0; s < X*Y; ++s )
   {
      if ( seen.has( s ) || grids[0][s] < back + D.kuszob )
         continue;
      let part = [ s ];
      seen.add( s );
      for ( let n = 0; n < part.length; ++n )
         for ( let d of [ [ -1, 0 ], [ 1, 0 ], [ 0, -1 ], [ 0, 1 ] ] )
         {
            let i = part[n]%X + d[0], j = Math.floor( part[n]/X ) + d[1], t = j*X + i;
            if ( i >= 0 && i < X && j >= 0 && j < Y && !seen.has( t ) && grids[0][t] >= back + D.kuszob )
            {
               seen.add( t );
               part.push( t );
            }
         }
      if ( part.length > core.length )
         core = part;
   }
   if ( core.length < D.legalabb || core.length > D.legfeljebb*X*Y )
      return null;
   let near = [], far = [];
   for ( let t = 0; t < X*Y; ++t )
   {
      let d = Math.min( ...core.map( c => Math.max( Math.abs( c%X - t%X ), Math.abs( Math.floor( c/X ) - Math.floor( t/X ) ) ) ) );
      if ( d > 0 )
         ( d <= 2*fine ? near : d > 3*fine ? far : [] ).push( t );
   }
   if ( near.length < D.legalabb || far.length < D.legalabb )
      return null;
   let extra = grids.map( g => near.reduce( ( a, t ) => a + g[t], 0 )/near.length - middle( far.map( t => g[t] ) ) );
   return extra[0] < D.jel ? null : extra.map( v => v/extra[0] );
}

// A változatok mérése a pontokban. Az ajánlás számolja ki, és a táblázat is ezt írja ki, hogy ne kelljen kétszer mérni.
var hkPointResult = null;
function hkPointResults( images )
{
   let M = images.map( hkMeasure );
   return { M: M, q: images.map( ( v, k ) => hkPointSpread( v, M[k] ) ), kept: hkTarget == "kitolt" ? null : hkHaloKept( images ) };
}

// A háttér kivonása a mintapontok alapján. keepColor: csak a modell fényességét vonja ki, a színét nem.
function hkDBE( win, keepColor )
{
   let image = win.mainView.image;
   // Csak akkor keres, ha ehhez a mérethez még nincs pont. Ha a felhasználó törölte őket, az az ő döntése.
   if ( hkPoints == null || hkPoints.w != image.width || hkPoints.h != image.height )
      hkPoints = hkFindBackground( image, hkTarget );
   if ( !hkPointsFit( image ) )
      throw new Error( L( "nincs elég háttérpont, legalább %1 kell", "there are not enough background points, at least %1 are needed", HK.hatterpont.legalabb ) );
   let W = image.width, H = image.height, R = hkPointRadius( W, H ), list = hkPoints.pont, v = hkPointValues( hkReader( image ), list );
   let three = c => [ c[0], 1, c.length < 3 ? 0 : c[1], c.length < 3 ? 0 : 1, c.length < 3 ? 0 : c[2], c.length < 3 ? 0 : 1 ];
   let P = new DynamicBackgroundExtraction;
   P.imageWidth = W;
   P.imageHeight = H;
   P.numberOfChannels = v[0].length;
   P.samples = list.map( ( p, i ) => [ Math.round( p.x*W ), Math.round( p.y*H ), R, 0, 4, 0 ].concat( three( v[i] ) ) );
   P.data = list.map( ( p, i ) => [ p.x, p.y ].concat( three( v[i] ) ) );
   P.defaultSampleRadius = R;
   P.derivativeOrder = 2;
   P.smoothing = hkTarget == "galaxis" || hkTarget == "halmaz" ? HK.dbe.kicsi : HK.dbe.simitas;   // kis célpontnál pontosabban követheti a hátteret
   P.ignoreWeights = false;
   if ( !keepColor )
   {
      P.targetCorrection = DynamicBackgroundExtraction.Subtract;
      P.normalize = true;
      P.discardModel = true;
      P.replaceTarget = true;
      hkExecute( P, win );
      return;
   }
   P.targetCorrection = DynamicBackgroundExtraction.None;
   P.discardModel = false;
   P.downsample = 1;
   P.modelId = "HK_hatter";
   let before = Array.from( ImageWindow.windows ).map( w => w.mainView.id ), model = null;
   hkExecute( P, win );
   for ( let w of Array.from( ImageWindow.windows ) )
      if ( before.indexOf( w.mainView.id ) < 0 )
         model = w;
   if ( model == null )
      throw new Error( L( "a DBE nem adott háttérmodellt", "DBE returned no background model" ) );
   hkWindows.push( model );
   try
   {
      if ( model.visible )
         model.hide();
      let id = model.mainView.id, M = hkMeasure( model.mainView.image );
      hkPixelMath( win, win.mainView.id + " - (" + id + "[0] + " + id + "[1] + " + id + "[2])/3 + " + M.med.toFixed( 8 ) );
   }
   finally
   {
      hkClose( model );
   }
}

// ---------------------------------------------------------------------------
// NYÚJTÁS
// ---------------------------------------------------------------------------

// A háttér szintje csatornánként: a kép sötétebb mezőinek mediánja. A teljes kép mediánja nem jó mérce, mert ha
// egy színes köd kitölti a kép nagy részét, akkor a köd számítana semlegesnek, és a háttér kapna ellenkező színt.
function hkBackColor( M )
{
   if ( M.grids.length < 3 )
      return M.channels;
   if ( M.back )
      return M.back;
   let sum = M.grids[0].map( ( q, i ) => q + M.grids[1][i] + M.grids[2][i] ), sorted = hkSort( sum.slice() );
   let low = hkQuantile( sorted, 0.03 ), high = hkQuantile( sorted, 0.25 );
   return M.grids.map( g => hkQuantile( hkSort( g.filter( ( q, i ) => sum[i] >= low && sum[i] <= high ) ), 0.5 ) );
}

// A három csatorna ugyanazt a középtónust kapja, így a színek aránya megmarad;
// a feketepont csatornánként úgy tolódik el, hogy a háttér semleges legyen.
function hkNeutral( M, c0, m )
{
   let back = hkBackColor( M ), mean = back.reduce( ( a, v ) => a + v, 0 )/back.length;
   return { c0: back.map( c => Math.min( 0.99, Math.max( 0, c0 + c - mean ) ) ),
            m: Math.min( 0.5, Math.max( 1.0e-6, m ) ) };
}

function hkStretchParams( M, target )
{
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   return hkNeutral( M, c0, Math.mtf( target, Math.max( M.med - c0, 1.0e-7 ) ) );
}

// Csillagtalan képhez: a feketepontot és a középtónust úgy választja meg, hogy
// a háttér és a fényes köd is a kért szintre kerüljön.
function hkToneParams( M, target )
{
   let odds = y => y/( 1 - y );
   let R = odds( target[1] )/odds( target[0] );
   let c0 = ( R*M.med - M.p99 )/( R - 1 );
   c0 = Math.min( Math.max( c0, 0 ), Math.max( 0, M.p001 ) );   // legfeljebb 0,1% vágódik le
   let x = Math.max( ( M.med - c0 )/( 1 - c0 ), 1.0e-7 );
   return hkNeutral( M, c0, Math.mtf( target[0], x ) );
}

function hkApplyStretch( win, s )
{
   let P = new HistogramTransformation;
   P.H = [ // árnyék, középtónus, csúcsfény, tartomány (R, G, B, RGB/K)
      [ s.c0[0], s.m, 1, 0, 1 ],
      [ s.c0[1], s.m, 1, 0, 1 ],
      [ s.c0[2], s.m, 1, 0, 1 ],
      [ 0, 0.5, 1, 0, 1 ]
   ];
   hkExecute( P, win );
}

// Megjelenítéshez bitkép; lineáris képnél ideiglenes nyújtással.
function hkRender( win, linear, stretch )
{
   if ( !linear )
      return win.mainView.image.render();
   let tmp = hkClone( win, "HK_nezet" );
   try
   {
      hkApplyStretch( tmp, stretch || hkStretchParams( hkMeasure( tmp.mainView.image ), 0.20 ) );
      return tmp.mainView.image.render();
   }
   finally
   {
      hkClose( tmp );
   }
}

// ---------------------------------------------------------------------------
// MÉRÉSEK: az ajánlás alapjául szolgáló számok a konzolra és a választások listájába
// ---------------------------------------------------------------------------

// A képpont fényessége; színes képnél a három csatorna átlaga.
function hkLevel( image )
{
   return image.numberOfChannels == 1 ? ( x, y ) => image.sample( x, y, 0 )
                                      : ( x, y ) => ( image.sample( x, y, 0 ) + image.sample( x, y, 1 ) + image.sample( x, y, 2 ) )/3;
}

// A négy sarok sötét részének fényessége az előnézet nyújtásában (0-1): bal felső, jobb felső, bal alsó, jobb alsó.
function hkCornerLevels( M )
{
   let n = M.grids[0].length, G = Math.sqrt( n ), corner = [ [], [], [], [] ];
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   for ( let i = 0; i < n; ++i )
   {
      let a = i % G, b = Math.floor( i/G ), x = M.grids.reduce( ( s, g ) => s + g[i], 0 )/M.grids.length;
      if ( ( a < 2 || a >= G - 2 ) && ( b < 3 || b >= G - 3 ) )
         corner[( a < 2 ? 0 : 1 ) + ( b < 3 ? 0 : 2 )].push( Math.mtf( m, Math.max( 0, ( x - c0 )/( 1 - c0 ) ) ) );
   }
   return corner.map( c => hkQuantile( hkSort( c ), 0.25 ) );
}

// Nyújtott képen mennyire egyenetlen a háttér? A legfényesebb sarok kimarad, mert abban köd is lehet;
// a többit a kép sötét részéhez is méri, mert mind a négy sarok lehet világosabb a közepénél.
function hkUneven( M )
{
   let n = M.grids[0].length, G = Math.sqrt( n ), corner = [ [], [], [], [] ], all = [];
   for ( let i = 0; i < n; ++i )
   {
      let a = i % G, b = Math.floor( i/G );
      all.push( M.grids.reduce( ( s, g ) => s + g[i], 0 )/M.grids.length );
      if ( ( a < 2 || a >= G - 2 ) && ( b < 3 || b >= G - 3 ) )
         corner[( a < 2 ? 0 : 1 ) + ( b < 3 ? 0 : 2 )].push( all[i] );
   }
   let v = hkSort( corner.map( c => hkQuantile( hkSort( c ), 0.25 ) ) );
   return v[2] - Math.min( v[0], hkQuantile( hkSort( all ), 0.1 ) );
}

// Mennyivel tér el a szélek közepének fényessége a sarkokétól? Ha a négy sarok egyformán sötét vagy világos,
// azt a sarkok eltérése nem mutatja. A szélek közül a két középső érték számít, mert valamelyikben köd is lehet.
function hkEdgeLevel( M )
{
   let n = M.grids[0].length, G = Math.sqrt( n ), side = [ [], [], [], [] ];
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   for ( let i = 0; i < n; ++i )
   {
      let a = i % G, b = Math.floor( i/G ), x = M.grids.reduce( ( s, g ) => s + g[i], 0 )/M.grids.length;
      let v = Math.mtf( m, Math.max( 0, ( x - c0 )/( 1 - c0 ) ) ), mid = q => q >= G/2 - 3 && q < G/2 + 3;
      if ( mid( a ) && ( b < 2 || b >= G - 2 ) )
         side[b < 2 ? 0 : 1].push( v );
      else if ( mid( b ) && ( a < 2 || a >= G - 2 ) )
         side[a < 2 ? 2 : 3].push( v );
   }
   let e = hkSort( side.map( q => hkQuantile( hkSort( q ), 0.25 ) ) );
   return ( e[1] + e[2] )/2;
}

// A kép mezőinek fényessége, automatikus nyújtással.
function hkLevels( M )
{
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   return M.grids[0].map( ( q, i ) => Math.mtf( m, Math.max( 0, ( M.grids.reduce( ( s, g ) => s + g[i], 0 )/M.grids.length - c0 )/( 1 - c0 ) ) ) );
}

// Mennyire lilák a képszélek? Csak az számít, ahol a vörös és a kék is erősebb a zöldnél, tehát a vörös köd nem.
function hkEdgePurple( M )
{
   if ( M.grids.length < 3 )
      return 0;
   let n = M.grids[0].length, G = Math.sqrt( n ), sum = 0, count = 0;
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   for ( let i = 0; i < n; ++i )
   {
      let a = i % G, b = Math.floor( i/G );
      if ( a >= 2 && b >= 2 && a < G - 2 && b < G - 2 )
         continue;
      let c = M.grids.map( g => Math.mtf( m, Math.max( 0, ( g[i] - c0 )/( 1 - c0 ) ) ) );
      sum += Math.max( 0, Math.min( c[0], c[2] ) - c[1] );
      ++count;
   }
   return sum/count;
}

// A kép mekkora része valóban lila? A vörös köd itt sem számít.
function hkTruePurple( M )
{
   return M.grids.length < 3 ? 0 : M.grids[0].filter( ( q, i ) => Math.min( q, M.grids[2][i] ) - M.grids[1][i] > HK.valodilila[0] ).length/M.grids[0].length;
}

// A zöldet emeli a vörös és a kék közül a gyengébbhez, ahol mindkettő erősebb nála. A vörös és a kék ködhöz nem nyúl.
function hkRemoveTruePurple( win, amount )
{
   let c = win.mainView.id, P = new PixelMath;
   P.expression = c + "[0]";
   P.expression1 = c + "[1] + " + amount.toFixed( 2 ) + "*max(0, min(" + c + "[0], " + c + "[2]) - " + c + "[1])";
   P.expression2 = c + "[2]";
   P.useSingleExpression = false;
   P.createNewImage = false;
   P.rescale = false;
   P.truncate = true;
   P.truncateLower = 0;
   P.truncateUpper = 1;
   hkExecute( P, win );
}

// Derengés egy kis célpont körül: a célpontot övező gyűrű és a képszélek fényességének különbsége.
// kicsi: a célpont a kép kis részét foglalja el, tehát a gyűrű valóban háttér.
function hkGlow( M )
{
   let v = hkLevels( M ), G = Math.sqrt( v.length ), top = hkSort( v.slice() )[v.length - 5], mid = hkQuantile( hkSort( v.slice() ), 0.5 );
   let w = 0, cx = 0, cy = 0;
   v.forEach( ( q, i ) => {
      if ( q >= top && q > mid )
      {
         w += q - mid;
         cx += ( q - mid )*( i % G );
         cy += ( q - mid )*Math.floor( i/G );
      }
   } );
   if ( !( w > 0 ) )
      return { ertek: 0, kicsi: false };
   cx /= w;
   cy /= w;
   let ring = [], edge = [];
   v.forEach( ( q, i ) => {
      let a = i % G, b = Math.floor( i/G ), d = Math.sqrt( ( a - cx )*( a - cx ) + ( b - cy )*( b - cy ) );
      if ( a < 2 || b < 2 || a >= G - 2 || b >= G - 2 )
      {
         if ( d > 5 )
            edge.push( q );
      }
      else if ( d > 2.6 && d < 4.6 )
         ring.push( q );
   } );
   if ( ring.length < 8 || edge.length < 8 )
      return { ertek: 0, kicsi: false };
   let e = hkQuantile( hkSort( edge ), 0.5 );
   return { ertek: hkQuantile( hkSort( ring ), 0.5 ) - e, kicsi: top > e + 0.15 && v.filter( q => q > e + 0.15 ).length/v.length < HK.kicsi };
}

function hkFrameSpread( M )
{
   let c = hkSort( hkCornerLevels( M ) );
   return c[3] - c[0] + Math.abs( ( c[1] + c[2] )/2 - hkEdgeLevel( M ) );
}

// Zavaró színek: a zöldes és a lilás mezők aránya. A vörös köd rózsaszínje nem lila: ott a vörös uralkodik.
// blue: a fényes ködben sok a kékeszöld (OIII); red: vörös köd van a képen. Ilyenkor a színek kivétele a ködnek ártana.
function hkCast( M )
{
   let n = M.grids[0].length, v = M.grids[0].map( ( q, i ) => M.grids.map( g => g[i] ) );
   let sum = v.map( c => c[0] + c[1] + c[2] ), high = hkQuantile( hkSort( sum.slice() ), 0.85 );
   let part = f => v.filter( f ).length/n;
   let green = c => c[1] - ( c[0] + c[2] )/2;
   return { green: part( c => c[1] > c[0] && c[1] > c[2] && green( c ) > 0.012 ),
            purple: part( c => { let p = Math.min( c[0], c[2] ) - c[1]; return p > 0.015 && Math.abs( c[0] - c[2] ) < 1.5*p; } ),
            teal: v.filter( ( c, i ) => sum[i] >= high && green( c ) > 0.012 ).length/( 0.15*n ) > 0.15,
            red: part( c => c[0] - Math.max( c[1], c[2] ) > 0.06 ) > 0.03 };
}

// A kép mekkora része enyhén zöldes? Itt elég, ha a zöld a legerősebb csatorna.
function hkWeakGreen( M )
{
   let g = M.grids, n = g[0].length, part = 0;
   for ( let i = 0; i < n; ++i )
      if ( g[1][i] - Math.max( g[0][i], g[2][i] ) > HK.gyengezold[0] )
         ++part;
   return part/n;
}

// Mennyire foltos a háttér színe? A sötétebb mezők színe mennyire tér el a környezetükétől (kékes és barnás,
// illetve zöldes és lilás irányban). A nagy területen egyforma szín, például egy porfelhőé, nem számít foltnak.
// Az eredmény a háttér fényességéhez viszonyított érték, mert ugyanakkora eltérés sötét háttéren jobban látszik.
function hkColorPatches( M )
{
   if ( M.grids.length < 3 )
      return 0;
   let n = M.grids[0].length, G = Math.sqrt( n ), sum = M.grids[0].map( ( q, i ) => q + M.grids[1][i] + M.grids[2][i] );
   let limit = hkQuantile( hkSort( sum.slice() ), 0.7 ), total = 0;
   for ( let f of [ i => M.grids[0][i] - M.grids[2][i], i => M.grids[1][i] - ( M.grids[0][i] + M.grids[2][i] )/2 ] )
   {
      let d = [];
      for ( let y = 1; y < G - 1; ++y )
         for ( let x = 1; x < G - 1; ++x )
         {
            let i = y*G + x, near = [];
            if ( sum[i] > limit )
               continue;
            for ( let b = Math.max( 0, y - 2 ); b <= Math.min( G - 1, y + 2 ); ++b )
               for ( let a = Math.max( 0, x - 2 ); a <= Math.min( G - 1, x + 2 ); ++a )
                  near.push( f( b*G + a ) );
            d.push( Math.abs( f( i ) - hkQuantile( hkSort( near ), 0.5 ) ) );
         }
      let v = d.length ? d.reduce( ( a, b ) => a + b, 0 )/d.length : 0;
      total += v*v;
   }
   let back = hkQuantile( hkSort( sum.filter( q => q <= limit ) ), 0.5 )/3;
   return Math.sqrt( total )/Math.max( back, 0.05 );
}

// A visszatett csillagok színe a köd nélkül: { szin, lila }, vagy null, ha kevés a mérhető csillagpont.
// szin: átlagos telítettség; lila: a lilás pontok aránya. A lila nem valódi csillagszín, hanem színhiba.
function hkStarColors( image, starless )
{
   let a = hkReader( image ), b = hkReader( starless ), W = a.width, H = a.height;
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/1000000 ) ) ), n = 0, color = 0, purple = 0;
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
      {
         let c = [ 0, 1, 2 ].map( k => 1 - ( 1 - a.sample( x, y, k ) )/Math.max( 0.02, 1 - b.sample( x, y, k ) ) );
         let top = Math.max( c[0], c[1], c[2] );
         if ( top < 0.30 || top > 0.90 )
            continue;   // háttér, illetve beégett csillagmag
         ++n;
         color += 1 - Math.max( 0, Math.min( c[0], c[1], c[2] ) )/top;
         if ( Math.min( c[0], c[2] ) > c[1] && ( c[0] + c[2] )/2 - c[1] > 0.03 )
            ++purple;
      }
   return n < 200 ? null : { szin: color/n, lila: purple/n };
}

// Nagyon megnőttek a színfoltok?
function hkMoreCast( before, after )
{
   let a = hkCast( before ), b = hkCast( after );
   return b.green + b.purple > a.green + a.purple + 0.10;
}

// Finom részlet csak a kiinduló kép legfényesebb tizedében: a zajos háttér elfedné a különbséget.
function hkBrightDetail( image, base )
{
   image = hkReader( image );
   base = hkReader( base );
   let W = image.width, H = image.height, v = hkLevel( image ), b = hkLevel( base ), r = Math.max( 3, Math.round( W/300 ) );
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/40000 ) ) ), p = [], sum = 0;
   let smooth = ( x, y ) => ( b( x, y ) + b( x - 2, y ) + b( x + 2, y ) + b( x, y - 2 ) + b( x, y + 2 ) )/5;
   for ( let y = r; y < H - r; y += step )
      for ( let x = r; x < W - r; x += step )
         p.push( [ smooth( x, y ), x, y ] );
   p.sort( ( a, c ) => c[0] - a[0] );
   p = p.slice( 0, Math.ceil( p.length/10 ) );
   for ( let [ q, x, y ] of p )
      sum += Math.abs( v( x, y ) - ( v( x - r, y ) + v( x + r, y ) + v( x, y - r ) + v( x, y + r ) )/4 );
   return p.length ? sum/p.length : 0;
}

// Mennyit változott a halvány köd és por (a háttérnél fényesebb, de nem a legfényesebb mezők)? 1 = semmit.
function hkFaintKept( before, after )
{
   let level = m => m.grids[0].map( ( q, i ) => m.grids.reduce( ( s, g ) => s + g[i], 0 )/m.grids.length );
   let a = level( before ), b = level( after ), t = hkSort( a.slice() ), lo = hkQuantile( t, 0.55 ), hi = hkQuantile( t, 0.92 ), x = 0, y = 0;
   a.forEach( ( q, i ) => {
      if ( q >= lo && q <= hi )
      {
         x += q;
         y += b[i];
      }
   } );
   return x > 0 ? y/x : 1;
}

// A háttér foltossága: mennyire térnek el egymástól a kiinduló kép (base) sötétebbik felébe eső mezők?
function hkPatches( base, M )
{
   let level = m => m.grids[0].map( ( q, i ) => m.grids.reduce( ( s, g ) => s + g[i], 0 )/m.grids.length );
   let b = level( base ), limit = hkQuantile( hkSort( b.slice() ), 0.5 );
   let v = hkSort( level( M ).filter( ( q, i ) => b[i] <= limit ) );
   return hkQuantile( v, 0.84 ) - hkQuantile( v, 0.16 );
}

// A kép mekkora része majdnem fekete a nyújtás után?
function hkDarkPart( image )
{
   image = hkReader( image );
   // 9 pont átlaga, különben a szemcse sötét képpontjai is fekete résznek számítanának.
   let W = image.width, H = image.height, d = Math.max( 1, Math.round( W/2000 ) ), v = hkLevel( image );
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/40000 ) ) ), n = 0, dark = 0;
   for ( let y = d; y < H - d; y += step )
      for ( let x = d; x < W - d; x += step, ++n )
      {
         let sum = 0;
         for ( let j = -d; j <= d; j += d )
            for ( let i = -d; i <= d; i += d )
               sum += v( x + i, y + j );
         if ( sum/9 <= 0.06 )
            ++dark;
      }
   return dark/n;
}

// Mennyit vett ki az egyik kép a másikhoz képest? Az eltérések középértéke.
function hkRemoved( a, b )
{
   a = hkReader( a );
   b = hkReader( b );
   let W = a.width, H = a.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/40000 ) ) ), d = [];
   let ch = a.numberOfChannels == 1 ? [ 0 ] : [ 0, 1, 2 ];
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
         d.push( ch.reduce( ( s, k ) => s + Math.abs( a.sample( x, y, k ) - b.sample( x, y, k ) ), 0 )/ch.length );
   return hkQuantile( hkSort( d ), 0.5 );
}

// Finom részlet: mennyire tér el egy pont a környezetétől, átlagosan.
function hkDetail( image )
{
   image = hkReader( image );
   let W = image.width, H = image.height, v = hkLevel( image ), r = Math.max( 3, Math.round( W/300 ) );
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/40000 ) ) ), n = 0, sum = 0;
   for ( let y = r; y < H - r; y += step )
      for ( let x = r; x < W - r; x += step, ++n )
         sum += Math.abs( v( x, y ) - ( v( x - r, y ) + v( x + r, y ) + v( x, y - r ) + v( x, y + r ) )/4 );
   return n ? sum/n : 0;
}

// Azoknak a pontoknak az aránya, ahol a kép (a másik képhez képest) legalább ennyivel fényesebb.
function hkAbove( image, base, limit )
{
   image = hkReader( image );
   let v = hkLevel( image ), b = () => 0;
   if ( base )
      b = hkLevel( hkReader( base ) );
   let W = image.width, H = image.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/160000 ) ) ), n = 0, k = 0;
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step, ++n )
         if ( v( x, y ) - b( x, y ) >= limit )
            ++k;
   return k/n;
}

// A legnagyobb, beégett csillag szélessége képpontban a csúcs ötödénél, vagy 0. A nagy kiterjedésű ködmag nem számít:
// a nagyon széles fényes folt csak akkor csillag, ha a teteje lapos (beégett), az oldala pedig meredek.
function hkWidestStar( image, M )
{
   image = hkReader( image );
   let W = image.width, H = image.height, v = hkLevel( image ), s = 4, B = 64, limit = Math.max( 40, Math.round( 0.015*W ) ), far = Math.max( limit, Math.round( 0.05*W ) );
   let tops = {}, best = 0;
   for ( let y = 0; y < H; y += s )
      for ( let x = 0; x < W; x += s )
      {
         let p = v( x, y ), key = Math.floor( y/B )*10000 + Math.floor( x/B );
         if ( p > 0.15 && ( !tops[key] || p > tops[key].p ) )
            tops[key] = { p: p, x: x, y: y };
      }
   for ( let t of Object.values( tops ).filter( t => t.p - M.med > 20*M.noise ).sort( ( a, b ) => b.p - a.p ).slice( 0, 60 ) )
   {
      // Négy irányban, és a legkisebb számít, így a tüskék nem zavarnak.
      let across = part => {
         let level = M.med + part*( t.p - M.med ), width = 1.0e9;
         for ( let [ dx, dy ] of [ [ 1, 0 ], [ 0, 1 ], [ 1, 1 ], [ 1, -1 ] ] )
         {
            let n = 1;
            for ( let side of [ 1, -1 ] )
               for ( let d = 1; d <= far; ++d, ++n )
               {
                  let x = t.x + side*d*dx, y = t.y + side*d*dy;
                  if ( x < 0 || y < 0 || x >= W || y >= H || v( x, y ) < level )
                     break;
               }
            width = Math.min( width, n*Math.sqrt( dx*dx + dy*dy ) );
         }
         return width;
      };
      let width = across( 0.2 );
      if ( width >= limit )
      {
         // Egy nagy csillag udvarának a széle maga nem csillag: csak a környék legfényesebb pontja számít.
         let bx = Math.floor( t.x/B ), by = Math.floor( t.y/B ), top = true;
         for ( let j = -2; j <= 2; ++j )
            for ( let i = -2; i <= 2; ++i )
            {
               let o = tops[( by + j )*10000 + bx + i];
               top = top && !( o && o.p > t.p );
            }
         if ( !top || width >= far || across( 0.8 ) < 0.2*width )
            continue;
      }
      best = Math.max( best, width );
   }
   return best;
}

// Az átlagos csillagméret, a legnagyobb csillag, és hogy ez kiugróan nagy-e. Az eredményt M megjegyzi.
function hkStarInfo( M, image )
{
   if ( !M.star )
   {
      let size = hkStarSize( image, M.med ), widest = hkWidestStar( image, M );
      M.star = { size: size, widest: widest, big: widest >= Math.max( 10, 3*( size || 4 ) ) };
   }
   return M.star;
}

function hkBigStarReason( M )
{
   return L( "van a képen nagyon fényes csillag (kb. %1 képpont széles), és az erősebb élesítés a leválasztása után gyűrűt hagyhat a helyén. A köd a csillagok leválasztása után külön kap élesítést",
             "there is a very bright star in the image (about %1 pixels wide), and stronger sharpening may leave a ring in its place after star removal. The nebula is sharpened separately once the stars are removed", M.star.widest.toFixed( 0 ) );
}

// Oszlopokba rendezett sorok. rows: [ [ név, érték, ... ] ]
function hkTable( heads, rows )
{
   let all = [ [ "" ].concat( heads ) ].concat( rows ).map( r => r.map( String ) );
   let width = all[0].map( ( h, i ) => Math.max.apply( null, all.map( r => r[i].length ) ) );
   return all.map( r => r.map( ( c, i ) => i == 0 ? c + " ".repeat( width[i] - c.length ) : " ".repeat( width[i] - c.length ) + c ).join( "  " ) );
}

// Az egyes változatok mért adatai. sets: [ { cim, images } ]; info: { M, image, base }.
// Függvényt ad vissza, amely a sorokat az éppen beállított nyelven írja ki, vagy null-t.
function hkFigures( kind, names, sets, info )
{
   let pc = v => ( 100*v ).toFixed( 1 ) + "%", hundred = v => ( 100*v ).toFixed( 1 );
   let table = ( heads, cells ) => () => hkTable( heads(), names.map( ( n, i ) => [ ( i + 1 ) + ". " + n ].concat( cells.map( c => c[i] ) ) ) );
   if ( kind == "eles" )
   {
      let s = hkStarInfo( info.M, info.image ), snr = hkSNR( info.M );
      return () => [ L( "Jel-zaj arány: %1", "Signal-to-noise ratio: %1", snr.toFixed( 0 ) ),
                     L( "Átlagos csillagméret: %1 képpont, a legnagyobb csillag: %2 képpont", "Average star size: %1 pixels, largest star: %2 pixels",
                        s.size ? s.size.toFixed( 1 ) : "-", s.widest ? s.widest.toFixed( 0 ) : "-" ) +
                     ( s.big ? L( " (kiugróan fényes)", " (exceptionally bright)" ) : "" ) ].map( String );
   }
   let images = sets[0].images;
   switch ( kind )
   {
   case "hatter":
      {
         let c = images.map( q => hkCornerLevels( hkMeasure( q ) ) );
         let f = table( () => [ L( "BF", "TL" ), L( "JF", "TR" ), L( "BA", "BL" ), L( "JA", "BR" ), L( "eltérés", "spread" ), L( "szélek", "edges" ), L( "lila szél", "purple edge" ) ],
                       [ 0, 1, 2, 3 ].map( k => c.map( v => hundred( v[k] ) ) ).concat( [ c.map( v => hundred( Math.max.apply( null, v ) - Math.min.apply( null, v ) ) ), images.map( q => hundred( hkEdgeLevel( hkMeasure( q ) ) ) ), images.map( q => ( 100*hkEdgePurple( hkMeasure( q ) ) ).toFixed( 2 ) ) ] ) );
         let result = hkPointsFit( images[0] ) ? hkPointResult && hkPointResult.q.length == images.length ? hkPointResult : hkPointResults( images ) : null;
         hkPointResult = null;
         let p = result ? result.q : null, kept = result ? result.kept : null, check = p && hkPoints.proba.length >= HK.hatterpont.legalabb;
         let g = p ? table( () => [ L( "fényesség", "brightness" ), L( "szín", "color" ) ].concat( kept ? [ L( "halvány fény", "faint light" ) ] : [] ),
                            [ p.map( v => hundred( v.feny ) ), p.map( v => hundred( v.szin ) ) ].concat( kept ? [ kept.map( v => Math.round( 100*v ) + "%" ) ] : [] ) ) : null, count = p ? [ hkPoints.pont.length, hkPoints.proba.length ] : null;
         return () => [ String( L( "A sarkok és a szélek közepének fényessége:", "Brightness of the corners and of the middle of the edges:" ) ) ].concat( f(), g ? [ String( check
            ? L( "A háttér ingadozása %1 ellenőrző ponton (a DBE %2 másik pontot használ):", "Variation of the background at %1 check points (DBE uses %2 other points):", count[1], count[0] )
            : L( "A háttér ingadozása a %1 mintapontban (ellenőrző pont nincs elég):", "Variation of the background at the %1 sample points (too few check points):", count[0] ) ) ].concat( g() ) : [] );
      }
   case "zaj":
      {
         let cells = sets.map( s => {
            let n = s.images.map( q => hkMeasure( q ).noise );
            return n.map( v => ( 100*v/n[0] ).toFixed( 0 ) + "%" );
         } );
         return table( () => sets.map( s => sets.length == 1 ? L( "maradék szemcse", "remaining grain" ) : L( "szemcse: %1", "grain: %1", s.cim ) ), cells );
      }
   case "reszlet":
      {
         let d = images.map( q => hkBrightDetail( q, images[0] ) );
         return table( () => [ L( "a fényes köd részletei", "detail in the bright nebula" ) ], [ d.map( v => ( 100*v/Math.max( d[0], 1.0e-9 ) ).toFixed( 0 ) + "%" ) ] );
      }
   case "szint":
   case "vilagositas":
      {
         let M = images.map( hkMeasure ), heads = [ L( "háttér", "backgr." ), L( "fényes", "bright" ), L( "fekete", "black" ), L( "beégett", "burnt" ) ];
         let cells = [ M.map( m => m.med.toFixed( 2 ) ), M.map( m => m.p99.toFixed( 2 ) ), images.map( q => pc( hkDarkPart( q ) ) ), images.map( q => pc( hkAbove( q, null, 0.98 ) ) ) ];
         // Ha a változatok fényessége nagyon eltér, a részlet mérőszáma csak a világosítást követné.
         if ( kind == "szint" )
         {
            let d = images.map( hkDetail );
            heads.push( L( "részlet", "detail" ) );
            cells.push( d.map( v => ( 100*v/Math.max( d[0], 1.0e-9 ) ).toFixed( 0 ) + "%" ) );
         }
         return table( () => heads, cells );
      }
   case "szin":
      {
         let M = images.map( hkMeasure );
         return table( () => [ L( "színesség", "color" ), L( "zöldes", "green" ), L( "lilás", "purple" ), L( "sarkok", "corners" ), L( "színfolt", "patches" ) ],
                       [ M.map( m => hundred( hkChroma( m ) ) ), M.map( m => pc( m.green ) ), M.map( m => pc( m.magenta ) ), M.map( m => hundred( hkCornerColor( m ) ) ), M.map( m => pc( hkColorPatches( m ) ) ) ] );
      }
   case "zold":
      return table( () => [ L( "zöldes rész", "greenish part" ) ], [ images.map( q => pc( hkMeasure( q ).green ) ) ] );
   case "csillag":
      return table( () => [ L( "csillagok a kép területén", "area covered by stars" ) ], [ images.map( q => ( 100*hkAbove( q, info.base, 0.10 ) ).toFixed( 2 ) + "%" ) ] );
   }
   return null;
}

// Kiírja a méréseket a konzolra. Hiba esetén a feldolgozás megy tovább nélkülük.
function hkPrintFigures( f )
{
   try
   {
      let figures = f();
      if ( figures )
      {
         console.writeln( "<end><cbr>  " + L( "Mérések:", "Measurements:" ) );
         for ( let line of figures() )
            console.writeln( "     " + line );
      }
      return figures;
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A méréseket nem sikerült kiírni: %1", "The measurements could not be shown: %1", e ) );
      return null;
   }
}

// A csillagok félértékszélessége képpontban, a csak csillagokat tartalmazó lineáris képen; null, ha kevés a mérhető.
function hkStarSize( image, background )
{
   image = hkReader( image );
   background = background || 0;
   let W = image.width, H = image.height, T = Math.min( 400, W, H ), found = [];
   let v = hkLevel( image ), raw = v;
   v = ( x, y ) => raw( x, y ) - background;
   for ( let [ fx, fy ] of [ [ 0.5, 0.5 ], [ 0.25, 0.25 ], [ 0.75, 0.25 ], [ 0.25, 0.75 ], [ 0.75, 0.75 ] ] )
   {
      let x0 = Math.round( fx*( W - T ) ), y0 = Math.round( fy*( H - T ) );
      for ( let y = y0 + 12; y < y0 + T - 12; ++y )
         for ( let x = x0 + 12; x < x0 + T - 12; ++x )
         {
            let p = v( x, y );
            if ( p < 0.01 || p > 0.60 )   // a halványak zajosak, a nagyon fényesek teteje lapos
               continue;
            let top = true;
            for ( let j = -2; j <= 2 && top; ++j )
               for ( let i = -2; i <= 2 && top; ++i )
                  if ( ( i || j ) && ( v( x + i, y + j ) > p || v( x + i, y + j ) == p && ( j < 0 || j == 0 && i < 0 ) ) )
                     top = false;
            if ( !top )
               continue;
            // Mind a négy irányban meddig csökken a felére?
            let sum = 0, ok = true;
            for ( let [ dx, dy ] of [ [ 1, 0 ], [ -1, 0 ], [ 0, 1 ], [ 0, -1 ] ] )
            {
               let a = p, d = 0;
               while ( ok && a > p/2 )
               {
                  let b = v( x + ( d + 1 )*dx, y + ( d + 1 )*dy );
                  if ( ++d > 10 )
                     ok = false;
                  else if ( b <= p/2 )
                     sum += d - 1 + ( a - p/2 )/Math.max( 1.0e-9, a - b );
                  a = b;
               }
            }
            if ( ok )
               found.push( { p: p, w: sum/2 } );
         }
   }
   if ( found.length < 10 )
      return null;
   // A fényesebb fele megbízhatóbb.
   found.sort( ( a, b ) => b.p - a.p );
   let w = hkSort( found.slice( 0, Math.max( 10, Math.ceil( found.length/2 ) ) ).map( f => f.w ) );
   return Math.min( 12, Math.max( 1, hkQuantile( w, 0.5 ) ) );
}

// Túljavítás: a kép egy része nullára esett, vagy a legsötétebb mező sokkal jobban elvált a
// háttértől, mint előtte. A szétválást a képek saját szórásához méri.
function hkOverdone( before, after )
{
   let depth = M => ( M.med - Math.min.apply( null, M.grids[0] ) )/Math.max( M.mad, 1.0e-9 );
   return after.zero > before.zero + 0.0005 || depth( after ) > Math.max( 1.5*depth( before ), 1.5 );
}

// BlurXTerminator csak a ködre, kézi PSF-fel: csillagok nélküli képen nincs miből automatikusan mérni.
function hkBlurXNebula( amount, psf )
{
   let P = hkBlurX( { correct_only: false, stars: 0, nonstellar: amount } );
   P.auto_nonstellar_psf = false;
   let key = [ "nonstellar_diameter", "nonstellar_psf_diameter", "psf_diameter" ].find( k => P[k] !== undefined );
   if ( !key )
      throw new Error( L( "Ennek a BlurXTerminator-verziónak nem ismerem a PSF-beállítását.", "The PSF setting of this BlurXTerminator version is unknown." ) );
   P[key] = psf;
   return P;
}

// A kép átlagos színessége: a legerősebb és a leggyengébb csatorna különbsége.
function hkChroma( M )
{
   let n = M.grids[0].length, sum = 0;
   for ( let i = 0; i < n; ++i )
   {
      let v = M.grids.map( g => g[i] );
      sum += Math.max.apply( null, v ) - Math.min.apply( null, v );
   }
   return sum/n;
}

// A négy sarok színe mennyire tér el egymástól? A csatornák különbségének legnagyobb eltérése.
function hkCornerColor( M )
{
   let G = Math.sqrt( M.grids[0].length ), corner = [ [], [], [], [] ];
   for ( let i = 0; i < G*G; ++i )
   {
      let a = i % G, b = Math.floor( i/G );
      if ( ( a < 2 || a >= G - 2 ) && ( b < 2 || b >= G - 2 ) )
         corner[( a < 2 ? 0 : 1 ) + ( b < 2 ? 0 : 2 )].push( i );
   }
   let worst = 0;
   for ( let p of [ [ 0, 1 ], [ 0, 2 ], [ 1, 2 ] ] )
   {
      let v = corner.map( c => c.reduce( ( a, i ) => a + M.grids[p[0]][i] - M.grids[p[1]][i], 0 )/c.length );
      worst = Math.max( worst, Math.max.apply( null, v ) - Math.min.apply( null, v ) );
   }
   return worst;
}

// ---------------------------------------------------------------------------
// LÉPÉSEK
//
// variants( state ) -> [ { nev, leiras, run( win, state ) } ]
// suggest( M, state, variants, results ) -> { index, miert }
// ---------------------------------------------------------------------------

function hkNoop() {}

var hkSteps = [
// A vágás egyes PixInsight-verziókban törli az asztrometriai megoldást, ezért a
// színkalibráció az első.
{
   nev: L( "Színkalibráció", "Color calibration" ),
   meres: variants => {
      if ( !variants.some( v => v.sigma != null ) )
         return null;
      return () => hkTable( [ L( "csillagszínek szórása", "scatter of star colors" ) ], variants.map( ( v, i ) => [ ( i + 1 ) + ". " + v.nev, v.sigma != null ? v.sigma.toFixed( 2 ) : "-" ] ) );
   },
   mit: L( "Beállítja a helyes színarányokat. A csillagokból mér, ezért a leválasztásuk előtt kell futnia.", "Sets the correct color balance. It measures the stars, so it has to run before they are removed." ),
   ownStretch: true,
   variants: state => [
      { kulcs: "nincs", nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a kamera színegyensúlya.", "Keeps the camera color balance." ), run: hkNoop }
   ].concat( hkOriginal.hasAstrometricSolution ? [
      { kulcs: "spcc", optional: true, nev: L( "SPCC, szélessávú", "SPCC, broadband" ), leiras: L( "Szűrő nélkül, UV/IR- vagy fényszennyezés-szűrővel (CLS, IDAS) készült képhez.", "For images taken without a filter, or with a UV/IR cut or light pollution filter (CLS, IDAS)." ),
        run: function( win ) { this.sigma = hkSPCC( win, false ); } },
      { kulcs: "dual", optional: true, nev: L( "SPCC, kétsávos", "SPCC, dual-band" ), leiras: L( "H-alfa + OIII szűrőhöz, például L-eXtreme.", "For H-alpha + OIII filters such as the L-eXtreme." ),
        run: function( win, state, result ) { this.sigma = hkSPCC( win, true ); result.dualband = true; } }
   ] : [] ).concat( [
      { kulcs: "egyszeru", optional: true, nev: L( "Egyszerű", "Simple" ), leiras: L( "ColorCalibration, a kép csillagai adják a fehéret.", "ColorCalibration, using the stars in the image as white." ),
        run: win => hkSimpleColor( win ) }
   ] ),
   suggest: ( M, state, variants ) => {
      let find = k => variants.findIndex( v => v.kulcs == k );
      let dual = hkIsDualband( hkOriginal );
      if ( dual && find( "dual" ) >= 0 )
         return { index: find( "dual" ), miert: L( "a fejléc szerint kétsávos szűrővel készült a kép", "according to the header the image was taken with a dual-band filter" ) };
      // Ugyanazokra a csillagokra illesztünk: amelyik modell szórása sokkal kisebb, az írja le jobban a szűrőt.
      let a = variants[find( "spcc" )], b = variants[find( "dual" )];
      if ( !dual && a && b && a.sigma != null && b.sigma != null && b.sigma < 0.6*a.sigma && a.sigma <= HK.spccJo )
         return { index: find( "spcc" ), miert: L( "a szélessávú illesztés is jó (szórás: %1). A kétsávosé kisebb (%2), de ez CLS- vagy más fényszennyezés-szűrőnél is így van, és azokhoz a szélessávú való. Csak akkor válaszd a kétsávosat, ha H-alfa + OIII szűrővel készült a kép",
                                                   "the broadband fit is good as well (scatter: %1). The dual-band one is lower (%2), but this also happens with a CLS or other light pollution filter, and those need the broadband one. Choose dual-band only if the image was taken with an H-alpha + OIII filter", a.sigma.toFixed( 2 ), b.sigma.toFixed( 2 ) ) };
      if ( a && b && a.sigma != null && b.sigma != null && b.sigma < 0.6*a.sigma )
         return { index: find( "dual" ), miert: L( "a csillagok színe sokkal jobban illik kétsávos szűrőhöz (szórás: %1, a szélessávúnál %2). Ha szélessávú vagy fényszennyezés-szűrővel (CLS, IDAS) készült, válaszd a szélessávút", "the star colors fit a dual-band filter much better (scatter: %1, broadband: %2). If a broadband or light pollution filter (CLS, IDAS) was used, choose the broadband one", b.sigma.toFixed( 2 ), a.sigma.toFixed( 2 ) ) };
      if ( !dual && find( "spcc" ) >= 0 )
         return { index: find( "spcc" ), miert: L( "ez a legpontosabb. Ha kétsávos szűrőt használtál, válaszd a kétsávosat", "it is the most accurate. If you used a dual-band filter, choose the dual-band one" ) };
      if ( find( "egyszeru" ) >= 0 )
         return { index: find( "egyszeru" ), miert: hkOriginal.hasAstrometricSolution
            ? L( "a képen van asztrometriai megoldás, de a csillagok mért színe nem illik elég jól a katalógushoz, ezért a szélessávú SPCC nem megbízható. Pontatlan megoldás vagy sűrű csillagmező is okozhatja. Az ImageSolver újrafuttatása segíthet", "the image has an astrometric solution, but the measured star colors do not fit the catalog well enough, so the broadband SPCC is not reliable. An inaccurate solution or a crowded star field can cause this. Running ImageSolver again may help" )
            : L( "a képnek nincs asztrometriai megoldása. A pontosabb SPCC-hez előbb futtasd az ImageSolver scriptet", "the image has no astrometric solution. For the more accurate SPCC, run the ImageSolver script first" ) };
      return { index: 0, miert: L( "egyik színkalibráció sem futott le, az ok a konzolon olvasható", "none of the color calibrations completed; see the console for the reason" ) };
   }
},
{
   nev: L( "Zöld elszíneződés", "Green cast" ),
   adat: "zold",
   mit: L( "SCNR: visszaveszi a zöld többletet. Kétsávos képnél a kékeszöld OIII-ködöt is kékebbé teszi.", "SCNR: reduces excess green. In dual-band images it also turns teal OIII nebulosity bluer." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.zold.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Teljes", "Full" ),
         leiras: L( "Mérték: %1", "Amount: %1", a.toFixed( 2 ) ),
         run: win => hkSCNR( win, a )
      } ) ) ),
   suggest: ( M, state ) => ( state.dualband || M.green > 0.25 )
      ? { index: 2, miert: state.dualband
          ? L( "kétsávos képnél a csillagok és a háttér így veszti el a zöldes színt. Ha a kékeszöld OIII-ködöt meg akarod tartani, válaszd az enyhét", "in dual-band images this removes the greenish tint from the stars and background. To keep teal OIII nebulosity, choose the mild one" )
          : L( "a kép nagy része zöldes", "much of the image is greenish" ) }
      : ( M.green > 0.05 )
      ? { index: 1, miert: L( "több helyen is van zöld többlet", "there is excess green in several places" ) }
      : { index: 0, miert: L( "nincs számottevő zöld többlet", "there is no significant excess green" ) }
},
{
   nev: L( "Szélek levágása", "Crop edges" ),
   mit: L( "Leveszi az illesztésből és a ditherből maradt hibás széleket.", "Removes the bad edges left by registration and dithering." ),
   variants: () => [ 0, 1, 3, 5 ].map( pc => ( {
      nev: pc == 0 ? L( "Nincs vágás", "No crop" ) : L( "Vágás: %1%", "Crop: %1%", pc ),
      leiras: pc == 0 ? L( "A teljes képmező megmarad.", "Keeps the full field." ) : L( "Minden oldalról %1% lekerül.", "Removes %1% from every side.", pc ),
      run: pc == 0 ? hkNoop : win => {
         let w = Math.round( win.mainView.image.width*pc/100 );
         let h = Math.round( win.mainView.image.height*pc/100 );
         hkCrop( win, w, h, w, h );
      }
   } ) ),
   suggest: ( M, state ) => {
      let b = hkBlackBorder( state.win.mainView.image );
      if ( b == 0 )
         return { index: 0, miert: L( "nem találtam fekete sávot a széleken. Ha halvány csíkot látsz, válaszd az 1%-ot", "no black border was found. If you see a faint strip at the edge, choose 1%" ) };
      return { index: b <= 1 ? 1 : b <= 3 ? 2 : 3, miert: L( "fekete sáv van a kép szélén, körülbelül %1%", "there is a black border, about %1%", b.toFixed( 1 ) ) };
   }
},
{
   nev: L( "Élesítés", "Sharpening" ),
   adat: "eles",
   mit: L( "BlurXTerminator: javítja a csillagokat, és visszahozza a köd részleteit.", "BlurXTerminator: corrects the stars and recovers nebula detail." ),
   crop: true,
   skip: true,
   variants: () => HK.blurx.map( b => ( {
      nev: b.nev,
      leiras: b.correct_only ? L( "A csillagokat javítja. A köd a csillagok leválasztása után külön kap élesítést, így fényes csillagnál kisebb a gyűrű esélye.", "Corrects the stars. The nebula is sharpened separately after star removal, so a ring around a bright star is less likely." )
                             : L( "Csillag: %1, köd: %2", "Stars: %1, nebula: %2", b.stars.toFixed( 2 ), b.nonstellar.toFixed( 2 ) ),
      run: ( win, state, result ) => {
         hkExecute( hkBlurX( b ), win );
         result.late = b.correct_only;   // a köd élesítése ilyenkor külön lépés
      }
   } ) ),
   suggest: ( M, state ) => hkStarInfo( M, state.win.mainView.image ).big
      ? { index: 0, miert: hkBigStarReason( M ) }
      : ( hkSNR( M ) < 6 )
      ? { index: 0, miert: L( "a kép még zajos, az élesítés a zajból is mintázatot csinálna", "the image is still noisy, and sharpening would turn noise into patterns" ) }
      : { index: 2, miert: L( "ennyi jel elbírja, és ez hozza ki a legtöbb részletet. Ha a szálak vagy a csillagok műviesnek látszanak, válaszd a mérsékeltet", "the signal is good enough for it and it brings out the most detail. If the filaments or stars look artificial, choose the moderate one" ) }
},
{
   nev: L( "Csillagok leválasztása", "Star removal" ),
   mit: L( "StarXTerminator közvetlenül az élesítés után, még a lineáris képen. Innentől minden lépés csak a ködöt éri.", "StarXTerminator right after sharpening, on the still linear image. From here on, every step affects only the nebula." ),
   variants: () => [
      { nev: L( "Csillagok nélkül", "Without stars" ), leiras: L( "A csillagok külön képre kerülnek.", "The stars go to a separate image." ),
        run: ( win, state, result ) => {
           hkExecute( hkSet( new StarXTerminator, { unscreen: false } ), win );
           let stars = hkClone( state.win, "HK_csillagok" );
           result.stars = stars;
           hkPixelMath( stars, stars.mainView.id + " - " + win.mainView.id );
        } },
      { nev: L( "Csillagokkal együtt", "With stars" ), leiras: L( "Nem választja szét a képet.", "Does not split the image." ), run: hkNoop }
   ],
   suggest: () => ( { index: 0, miert: L( "így sem a háttér kiegyenlítését, sem a nyújtást nem zavarják a csillagok", "this way the stars disturb neither the gradient removal nor the stretch" ) } )
},
{
   nev: L( "Köd élesítése", "Nebula sharpening" ),
   adat: "reszlet",
   mit: L( "BlurXTerminator a csillagok nélküli képen, kézi PSF-fel. A PSF méretét a script a leválasztott csillagokon méri meg.", "BlurXTerminator on the starless image with a manual PSF. The script measures the PSF size on the removed stars." ),
   crop: true,
   when: state => !!state.late && state.stars != null,
   variants: state => {
      let psf = hkStarSize( state.stars.mainView.image );
      if ( psf == null )
         console.warningln( "** " + L( "Kevés a mérhető csillag, ezért 4 képpontos PSF-fel számolok.", "Too few measurable stars, so a PSF of 4 pixels is used." ) );
      psf = psf || 4;
      return [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat( HK.blurx.filter( b => !b.correct_only ).map( b => ( {
         nev: b.nev,
         leiras: L( "Köd: %1, PSF: %2 képpont", "Nebula: %1, PSF: %2 pixels", b.nonstellar.toFixed( 2 ), psf.toFixed( 1 ) ),
         run: win => hkExecute( hkBlurXNebula( b.nonstellar, psf ), win )
      } ) ) );
   },
   suggest: M => ( hkSNR( M ) < 6 )
      ? { index: 0, miert: L( "a kép még zajos, az élesítés a zajból is mintázatot csinálna", "the image is still noisy, and sharpening would turn noise into patterns" ) }
      : { index: 1, miert: L( "a mérsékelt kiemeli a szálakat. Nézd meg a fényes csillagok helyét is, nem maradt-e ott gyűrű", "the moderate one brings out the filaments. Also check that no ring is left where the bright stars were" ) }
},
{
   nev: L( "Háttér kiegyenlítése", "Gradient removal" ),
   adat: "hatter",
   mit: L( "Kiveszi a fényszennyezés és a Hold okozta átmenetet. Az első változatok a GradientCorrectiont használják. A DBE-változatok csak az előbb látott pontokhoz igazítják a hátteret, ezért a ködöt jobban kímélik.", "Removes gradients caused by light pollution and the Moon. The first variants use GradientCorrection. The DBE variants fit the background only to the points you have just seen, so they spare the nebula." ),
   points: true,
   ownStretch: true,
   variants: () => [
      { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Nem nyúl a háttérhez.", "Leaves the background as it is." ), run: hkNoop },
      { nev: L( "Csak egyenletes lejtés", "Even slope only" ), leiras: L( "Egyetlen sima átmenetet vesz ki, a halvány ködöt nem követi.", "Removes one smooth slope and does not follow faint nebulosity." ),
        run: win => hkExecute( hkGC( 1 ), win ) },
      { nev: L( "Ívelt átmenet", "Curved gradient" ), leiras: L( "Azt is kiveszi, ha a sarkok világosabbak a kép közepénél.", "Also removes corners that are brighter than the middle of the image." ),
        run: win => hkExecute( hkGC( 2 ), win ) },
      { nev: L( "Teljes", "Full" ), leiras: L( "Foltokat is kiegyenlít, de halvány ködöt is elvihet.", "Also evens out patches, but may remove faint nebulosity." ),
        run: win => hkExecute( hkGC( 0 ), win ) },
      { nev: L( "Ívelt, két lépésben", "Curved, two passes" ), leiras: L( "A kis célpont körüli derengést is kiveszi.", "Also removes the glow around a small target." ),
        run: win => {
           hkExecute( hkGC( 2 ), win );
           // A védelem itt ki van kapcsolva, mert az a derengést is a célpont részének venné.
           let P = hkGC( 0 );
           P.scale = 4;
           P.protection = false;
           P.automaticConvergence = true;
           hkExecute( P, win );
        } },
      { nev: L( "Ívelt, erős sarkok", "Curved, strong corners" ), leiras: L( "A meredeken világosodó sarkokhoz. Halvány ködöt is elvihet.", "For corners that brighten steeply. May remove faint nebulosity." ),
        run: win => {
           hkExecute( hkGC( 2 ), win );
           let P = hkGC( 0 );
           P.scale = 3;
           P.protection = false;
           P.automaticConvergence = true;
           hkExecute( P, win );
        } },
      { nev: L( "DBE a pontokkal", "DBE with the points" ), leiras: L( "A háttér fényességét és színét is kiegyenlíti.", "Evens out the brightness and the color of the background." ),
        optional: true, run: win => hkDBE( win, false ) },
      { nev: L( "DBE, színtartó", "DBE, keeps color" ), leiras: L( "Csak a fényességet egyenlíti ki, a színekhez nem nyúl.", "Evens out the brightness only and leaves the colors alone." ),
        optional: true, run: win => hkDBE( win, true ) }
   ],
   suggest: ( M, state, variants, results ) => {
      let choose = () => {
      // Ha vannak ellenőrző pontok, azok döntenek: ezeket a DBE sem látta, ezért a mérés nem neki kedvez.
      let images = results.map( r => r.win.mainView.image );
      if ( hkPointsFit( images[0] ) && hkPoints.proba.length >= HK.hatterpont.legalabb )
      {
         let result = hkPointResults( images ), base = result.M[0], q = result.q, kept = result.kept;
         hkPointResult = result;
         let score = q.map( ( v, k ) => result.M[k].zero > base.zero + 0.0005 ? Infinity : v.feny + HK.dbe.szin*v.szin );
         // Ami a célpont körüli halvány fényt elviszi, az csak akkor jöhet szóba, ha nélküle erős átmenet maradna.
         let all = score, lost = null, few = i => false, percent = i => Math.max( 0, Math.round( 100*kept[i] ) );
         if ( kept )
         {
            // Az egyenletes lejtés nem tudja követni a ködöt, ezért az mindig megengedett, és hozzá képest számít a veszteség.
            let limit = HK.halofeny.marad*Math.min( 1, Math.max( 0, kept[1] ) );
            few = i => i > 1 && kept[i] < limit;
            let gentle = score.map( ( v, i ) => few( i ) ? Infinity : v ), a = Math.min( ...score ), b = Math.min( ...gentle );
            if ( !( b > HK.halofeny.eros && b > 2*a ) )
            {
               score = gentle;
               if ( b > a )
                  lost = all.indexOf( a );
            }
         }
         let note = answer => {
            if ( lost !== null && lost != answer.index )
               answer.miert = L( "%1. A(z) „%2” egyenletesebb lenne, de a célpont körüli halvány fényből csak %3% maradna meg", "%1. “%2” would be more even, but it would keep only %3% of the faint light around the target", answer.miert, variants[lost].nev, percent( lost ) );
            else if ( few( answer.index ) )
               answer.miert = L( "%1. A célpont körüli fényből %2% marad meg, de ennek nagy része valószínűleg maga az erős átmenet volt. Nézd meg, hogy a célpont halvány külső részei megmaradtak-e", "%1. %2% of the light around the target is kept, but most of what is gone was probably the strong gradient itself. Check that the faint outer parts of the target survive", answer.miert, percent( answer.index ) );
            return answer;
         };
         let best = Math.min.apply( null, score ), names = variants.map( v => v.nev.hu );
         // A kíméletesebb elöl; a DBE a ködöt jobban kíméli, mint a védelem nélküli GradientCorrection.
         let order = [ 0, 1, 2, names.indexOf( "DBE, színtartó" ), names.indexOf( "DBE a pontokkal" ), 4, 5, 3 ].filter( k => k >= 0 && k < score.length );
         let k = order.find( n => score[n] <= Math.max( HK.dbe.tures[0]*best, best + HK.dbe.tures[1] ) );
         let n = v => [ ( 100*q[v].feny ).toFixed( 1 ), ( 100*q[v].szin ).toFixed( 1 ) ];
         if ( k === 0 )
            return note( { index: 0, miert: q[0].feny < 0.05 && q[0].szin < 0.05 ? L( "a háttér már egyenletes: az ellenőrző pontokon a fényesség %1, a szín %2 egységnyit ingadozik, és a többi változat sem javít rajta sokat", "the background is already even: at the check points the brightness varies by %1 and the color by %2, and the other variants hardly improve on that", n( 0 )[0], n( 0 )[1] )
               : L( "a háttér az ellenőrző pontokon ingadozik (fényesség: %1, szín: %2), de ezen egyik változat sem javít sokat. Lehet, hogy néhány pont ködön van: a „Pontok módosítása” gombbal ellenőrizheted", "the background varies at the check points (brightness: %1, color: %2), but none of the variants improves this much. Some points may be on nebulosity: check them with “Edit the points”", n( 0 )[0], n( 0 )[1] ) } );
         if ( k > 0 )
            return note( { index: k, miert: L( "ez a legkíméletesebb változat, amely jól kiegyenlíti a hátteret. Az ellenőrző pontokon a fényesség ingadozása %1 helyett %3, a színé %2 helyett %4. Nézd meg, hogy a halvány köd megmarad-e", "this is the gentlest variant that evens out the background well. At the check points the variation is %3 instead of %1 in brightness and %4 instead of %2 in color. Check that the faint nebulosity survives", n( 0 )[0], n( 0 )[1], n( k )[0], n( k )[1] ) } );
      }
      // A mért sarkok és szélek döntenek. A kíméletesebb változat az első, a következő csak akkor kell, ha sokkal jobb.
      let g = hkGradient( M ), A = results.map( r => hkMeasure( r.win.mainView.image ) ), before = hkFrameSpread( A[0] );
      let left = A.map( ( a, k ) => k > 0 && hkOverdone( A[0], a ) ? 1 : hkFrameSpread( a ) ), i = 1;
      if ( left[2] < 0.8*left[i] )
         i = 2;
      if ( left[3] < 0.6*left[i] )
         i = 3;
      // A kizárt változatok helyett se ajánljon olyat, amely náluk is rosszabbul egyenlíti ki a sarkokat.
      let spread = A.map( hkFrameSpread ), edge = A.map( hkEdgePurple );
      if ( i == 3 && spread[3] > Math.min( spread[1], spread[2] ) )
         i = spread[2] < 0.8*spread[1] ? 2 : 1;
      if ( edge[i] > HK.szellila[0] )
      {
         let good = k => A[k] && k != i && edge[k] < HK.szellila[1]*edge[i] && spread[k] <= 1.1*spread[i] && A[k].zero <= A[0].zero + 0.0005;
         let j = [ 1, 2, 4, 5 ].find( good );
         // Az erősebb változat csak akkor kell, ha a szélek színe és a sarkok is jobbak lesznek tőle.
         if ( j == 4 && good( 5 ) && edge[5] < 0.8*edge[4] && spread[5] < spread[4] )
            j = 5;
         if ( j )
            return { index: j, miert: L( "a többi változat lilás szegélyt hagyna a kép szélén (%1 helyett %2), és a sarkokat sem egyenlítené ki jobban. Nézd meg, hogy a halvány köd megmarad-e", "the other variants would leave a purplish border along the edges (%2 instead of %1) and would not even out the corners any better. Check that the faint nebulosity survives", ( 100*edge[i] ).toFixed( 2 ), ( 100*edge[j] ).toFixed( 2 ) ) };
      }
      let numbers = [ ( 100*before ).toFixed( 0 ), ( 100*left[i] ).toFixed( 0 ) ];
      let glow = hkGlow( A[i] ), glow2 = A[4] ? hkGlow( A[4] ).ertek : glow.ertek;
      if ( glow.kicsi && glow.ertek > HK.fenykor[0] && glow2 < HK.fenykor[1]*glow.ertek && A[4].zero <= A[0].zero + 0.0005 )
         return { index: 4, miert: L( "a célpont kicsi, és az egyszeri kivonás után derengés maradna körülötte (%1 helyett %2). Nézd meg, hogy a célpont halvány széle megmarad-e, és nincs-e körülötte sötét gyűrű. Ha a derengés valódi köd, válaszd az egyszerűt", "the target is small, and a single pass would leave a glow around it (%2 instead of %1). Check that the faint outskirts survive and that there is no dark ring. If the glow is real nebulosity, choose the single pass", ( 100*glow.ertek ).toFixed( 1 ), ( 100*glow2 ).toFixed( 1 ) ) };
      if ( g.amplitude < 1 || g.r2 < 0.35 )
      {
         // Ha a köd kitölti a képet, a lejtés elvész benne, a sarkokon viszont még látszik.
         if ( before > HK.sarok && left[i] < 0.6*before )
            return { index: i, miert: L( "a köd kitölti a képet, de a sarkok és a szélek nem egyforma sötétek, és ez kiegyenlíti őket (eltérés: %1 helyett %2). Nézd meg, megmaradt-e a halvány köd", "the nebula fills the frame, but the corners and edges are not equally dark, and this evens them out (difference: %2 instead of %1). Check whether the faint nebulosity survives", numbers[0], numbers[1] ) };
         return { index: 0, miert: L( "nem látszik egyirányú átmenet, az eltérések inkább magából a ködből jönnek", "there is no one-directional gradient; the differences seem to come from the nebula itself" ) };
      }
      if ( left[i] < before )
         return { index: i, miert: L( "a háttér egyenetlen, és a legkíméletesebb változatok közül ez egyenlíti ki jól a sarkokat és a széleket (eltérés: %1 helyett %2). Nézd meg, hogy a halvány ködfátyol megmarad-e", "the background is uneven, and this is the gentlest variant that evens out the corners and edges well (difference: %2 instead of %1). Check that the faint nebulosity survives", numbers[0], numbers[1] ) };
      return { index: 1, miert: L( "a háttér egyenetlen, de a sarkok és a szélek alapján egyik változat sem egyértelműen jobb, ezért a legkíméletesebbet ajánlom. Nézd meg a többit is", "the background is uneven, but judging by the corners and edges none of the variants is clearly better, so the gentlest one is suggested. Look at the others too" ) };
      };
      let r = choose(), Q = hkMeasure( results[r.index].win.mainView.image );
      if ( Math.max.apply( null, hkCornerLevels( Q ) ) - hkEdgeLevel( Q ) > HK.vilagossarok )
         r.miert = L( "%1. A legvilágosabb sarok így is fényesebb a széleknél: ha ez valódi köd, hagyd így. Ha nem, a „Pontok módosítása” gombbal tegyél több pontot abba a sarokba", "%1. The brightest corner is still brighter than the edges: if it is real nebulosity, leave it. If not, use “Edit the points” and put more points into that corner", r.miert );
      return r;
   }
},
{
   nev: L( "Zajszűrés", "Noise reduction" ),
   adat: "zaj",
   mixed: true,
   mit: L( "NoiseXTerminator a még lineáris képen.", "NoiseXTerminator on the still linear image." ),
   crop: true,
   skip: true,
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Nincs zajszűrés.", "No noise reduction." ), run: hkNoop } ].concat( HK.noisex.map( ( d, i ) => ( {
      nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: L( "Mérték: %1", "Amount: %1", d.toFixed( 2 ) ),
      run: win => hkNoiseX( win, d )
   } ) ) ),
   suggest: M => {
      let s = hkSNR( M );
      if ( s < 6 )
         return { index: 3, miert: L( "a jel gyenge a zajhoz képest", "the signal is weak compared with the noise" ) };
      if ( s < 80 )
         return { index: 2, miert: L( "itt, a lineáris képen érdemes rendesen szűrni, hogy a nyújtás után már ne kelljen", "it is best to reduce noise properly here, on the linear image, so that little is needed after the stretch" ) };
      return { index: 1, miert: L( "nagyon jó a jel-zaj arány, elég egy kevés", "the signal-to-noise ratio is very good, so a little is enough" ) };
   }
},
{
   nev: L( "Nyújtás", "Stretch" ),
   adat: "vilagositas",
   mit: L( "Innentől látható, nem lineáris a kép.", "From here on the image is visible and nonlinear." ),
   stretches: true,
   variants: state => HK.nyujtas.map( ( t, i ) => ( {
      nev: [ L( "Sötétebb", "Darker" ), L( "Közepes", "Medium" ), L( "Világosabb", "Brighter" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: L( "Háttér: %1, fényes részek: legfeljebb %2", "Background: %1, highlights: up to %2", t[0].toFixed( 2 ), t[1].toFixed( 2 ) ),
      run: ( win, st, result ) => {
         let M = hkMeasure( win.mainView.image );
         // Kiterjedt ködnél a fényes oldal jóval hosszabb a sötétnél. Ha nem az
         // (kis galaxis, csillaghalmaz), a fényes célszint csak a zajt húzná szét,
         // ezért ott a szokásos, háttérhez igazított nyújtás fut.
         let extended = state.stars && M.p99 - M.med > 2*( M.med - M.p001 );
         let p = extended ? hkToneParams( M, t ) : hkStretchParams( M, t[0] );
         hkApplyStretch( win, p );
         result.stretch = p;
         if ( extended )
         {
            // Ha a feketepont korlátja miatt a köd laposabb maradt, görbe pótolja.
            let A = hkMeasure( win.mainView.image );
            if ( A.p99 < t[1] - 0.02 && A.p99 > A.med + 0.05 )
            {
               let P = new CurvesTransformation;
               P.K = [ [ 0, 0 ], [ A.med, A.med ], [ A.p99, t[1] ], [ 1, 1 ] ];
               hkExecute( P, win );
            }
         }
      }
   } ) ),
   suggest: ( M, state, variants, results ) => ( hkSNR( M ) < 6 )
      ? { index: 0, miert: L( "halvány a jel, a világosabb nyújtás a zajt is felhozná", "the signal is faint, and a brighter stretch would bring up the noise too" ) }
      : ( hkUneven( hkMeasure( results[2].win.mainView.image ) ) > HK.egyenetlen )
      ? { index: 1, miert: L( "a háttér még nem egyenletes, és a világosabb nyújtás a derengő sarkokat és a foltokat is felhozná. Ha a halvány köd fontosabb, válaszd a világosabbat", "the background is still uneven, and the brighter stretch would also bring up the glowing corners and patches. If the faint nebulosity matters more, choose the brighter one" ) }
      : ( Math.max.apply( null, hkMeasure( results[2].win.mainView.image ).grids.reduce( ( s, g ) => s.map( ( q, i ) => q + g[i]/3 ), new Array( M.grids[0].length ).fill( 0 ) ) ) > HK.fenyesmag )
      ? { index: 1, miert: L( "a világosabb nyújtás kifakítaná a köd fényes közepét, elvinné a színét és a részleteit. A halvány részeket a por kiemelése később is felhozza", "the brighter stretch would wash out the bright center of the nebula, along with its color and detail. The faint parts can still be brought up later in the dust step" ) }
      : { index: 2, miert: L( "a halvány ködrészek is jól látszanak. A fényes részeket a következő lépés húzza vissza", "the faint nebulosity shows well too. The next step pulls back the highlights" ) }
},
{
   nev: L( "Fényes részek visszahúzása", "Highlight compression" ),
   adat: "szint",
   mit: L( "A görbe egyenletesen sötétíti a legfényesebb részt. A HDRMultiscaleTransform helyi részletet is kiemel, de a nagyon fényes magot eltorzíthatja.", "The curve darkens the brightest part evenly. HDRMultiscaleTransform also brings out local detail, but can distort a very bright core." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.csucs.map( ( k, i ) => ( {
         nev: i == 0 ? L( "Görbe, enyhe", "Curve, mild" ) : L( "Görbe, erős", "Curve, strong" ),
         leiras: L( "CurvesTransformation", "CurvesTransformation" ),
         run: win => {
            let P = new CurvesTransformation;
            P.K = k;
            hkExecute( P, win );
         }
      } ) ),
      HK.hdr.map( ( n, i ) => ( {
         nev: i == 0 ? L( "HDR, közepes", "HDR, medium" ) : L( "HDR, erős", "HDR, strong" ),
         leiras: L( "%1 réteg", "%1 layers", n ),
         run: win => {
            let P = new HDRMultiscaleTransform;
            P.numberOfLayers = n;
            P.numberOfIterations = 1;
            P.medianTransform = true;
            P.luminanceMask = true;
            P.toLightness = true;
            P.preserveHue = true;
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: M => hkTarget == "halmaz"
      ? { index: 2, miert: L( "a halmaz magjára a végén még rákerülnek a csillagok, ezért kell fölötte a hely. A HDR a magot foltosra szedné szét", "the stars are still to be added on top of the cluster core, so it needs headroom. HDR would break the core up into patches" ) }
      : ( M.p995 > 0.90 )
      ? { index: 2, miert: L( "a mag majdnem beég. A görbe visszahozza, és nem csinál benne sötét foltot, mint a HDR", "the core is almost burnt out. The curve recovers it without creating dark patches the way HDR does" ) }
      : { index: 3, miert: ( M.p995 > 0.80 ) ? L( "a legfényesebb részek közel vannak a beégéshez", "the brightest parts are close to burning out" ) : L( "részletesebb lesz a köd legfényesebb része, és a kép nem lesz lapos", "the brightest part of the nebula gains detail and the image does not look flat" ) }
},
{
   nev: L( "Porfelhők kiemelése", "Dust and faint detail" ),
   adat: "vilagositas",
   mit: L( "CurvesTransformation: világosítja a halvány porfelhőket, a hátteret és a fényes ködöt közben szinte a helyén hagyja.", "CurvesTransformation: brightens faint dust clouds while leaving the background and the bright nebula almost unchanged." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.por.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erős", "Strong" ),
         leiras: i == 0 ? L( "Kicsit világosabb porfelhők.", "Slightly brighter dust." ) : L( "Határozottan kijönnek a porfelhők.", "The dust stands out clearly." ),
         run: ( win, state, result ) => {
            // A görbe a kép saját hátteréhez igazodik.
            let b = Math.min( 0.30, Math.max( 0.02, hkMeasure( state.win.mainView.image ).p05 ) );
            let P = new CurvesTransformation;
            P.K = [ [ 0, 0 ], [ b, b + 0.008*a ], [ b + 0.04, b + 0.04 + 0.033*a ], [ b + 0.10, b + 0.10 + 0.088*a ],
                    [ b + 0.22, b + 0.22 + 0.090*a ], [ b + 0.40, b + 0.40 + 0.042*a ], [ 1, 1 ] ];
            hkExecute( P, win );
            result.dust = true;
         }
      } ) ) ),
   suggest: ( M, state, variants, results ) => hkTarget == "halmaz"
      ? { index: 0, miert: L( "csillaghalmazt adtál meg, itt ez főleg a hátteret világosítaná. Ha por vagy köd is van a képen, próbáld az enyhét", "you chose a star cluster, and this would mostly brighten the background. If there is also dust or nebulosity, try the mild one" ) }
      : hkTarget == "kitolt" && !state.dualband && hkColorPatches( hkMeasure( results[1].win.mainView.image ) ) < 2*HK.foltos
      ? { index: 1, miert: L( "a megadott célpont kitölti a képet, így a halvány részek nagy része valódi köd vagy por. Az enyhe változat ezt úgy hozza ki, hogy a szemcse és a foltok alig erősödnek", "the target you chose fills the frame, so most of the faint parts are real nebulosity or dust. The mild variant brings them out without strengthening the grain and the patches much" ) }
      : state.dualband
      ? { index: 0, miert: L( "kétsávos szűrővel a por alig látszik, itt inkább csak a háttér világosodna", "dust is hardly visible through a dual-band filter; this would mostly brighten the background" ) }
      : ( hkUneven( M ) > HK.egyenetlen )
      ? { index: 0, miert: L( "a háttér nem egyenletes, és ez a görbe a sarkokat és a foltokat jobban felhozná, mint a ködöt. Ha valódi porfelhők vannak a képen, próbáld az enyhét", "the background is uneven, and this curve would bring up the corners and patches more than the nebula. If there are real dust clouds in the image, try the mild one" ) }
      : ( hkColorPatches( hkMeasure( results[1].win.mainView.image ) ) > HK.foltos )
      ? { index: 0, miert: L( "kevés a jel, és már az enyhe kiemelés is foltossá tenné a hátteret (%1%). Ha a por fontosabb, válaszd az enyhét", "the signal is weak, and even the mild variant would make the background patchy (%1%). If the dust matters more, choose the mild one", ( 100*hkColorPatches( hkMeasure( results[1].win.mainView.image ) ) ).toFixed( 1 ) ) }
      : hkSmallTarget( M ) && hkColorPatches( hkMeasure( results[2].win.mainView.image ) ) > HK.porfolt
      ? { index: 0, miert: L( "a célpont kicsi, és az erős kiemelés főleg a háttér színfoltjait hozná fel (%1%). Ha valódi por van a galaxis körül, próbáld az enyhét", "the target is small, and the strong variant would mostly bring up the color patches of the background (%1%). If there is real dust around the galaxy, try the mild one", ( 100*hkColorPatches( hkMeasure( results[2].win.mainView.image ) ) ).toFixed( 1 ) ) }
      : hkMoreCast( M, hkMeasure( results[2].win.mainView.image ) )
      ? { index: 1, miert: L( "van por a képen, de az erős kiemelés a zöldes vagy lilás színfoltokat is nagyon felhozná. Az elszíneződést egy későbbi lépés veszi ki", "there is dust in the image, but the strong variant would also bring up greenish or purplish color patches a lot. A later step removes the color cast" ) }
      : { index: 2, miert: L( "szélessávú képnél így látszanak jól a porfelhők. Ha nincs por a képen, vagy zajos a háttér, válaszd a változatlant", "in broadband images this makes the dust clouds show well. If there is no dust in the image or the background is noisy, choose unchanged" ) }
},
{
   nev: L( "Helyi kontraszt", "Local contrast" ),
   adat: "szint",
   mit: L( "LocalHistogramEqualization: kiemeli a szálakat és a sötét porsávokat.", "LocalHistogramEqualization: brings out filaments and dark dust lanes." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.lhe.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: L( "Mérték: %1", "Amount: %1", a.toFixed( 2 ) ),
         run: win => {
            let P = new LocalHistogramEqualization;
            P.radius = 110;
            P.slopeLimit = 1.5;
            P.amount = a;
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: ( M, state, variants, results ) => {
      if ( hkTarget == "halmaz" )
         return { index: 0, miert: L( "csillaghalmaznál nincs köd, amelynek a szálait ki kellene emelni, és a magból sötét foltok lennének", "a star cluster has no nebula filaments to bring out, and the core would get dark patches" ) };
      let A = hkMeasure( results[2].win.mainView.image );
      if ( hkSNR( M ) >= 6 && A.p995 < 0.85 && hkPatches( M, A ) < 1.05*hkPatches( M, M ) && hkDarkPart( results[2].win.mainView.image ) < HK.sotetresz )
         return { index: 2, miert: L( "a szálak jobban kiemelkednek, a háttér pedig a mérés szerint nem lesz tőle foltosabb. Nagyíts rá egy fényes szálra: ha keménynek vagy sötét szegélyűnek látod, válaszd az enyhét", "the filaments stand out more, and according to the measurement the background does not get more patchy. Zoom in on a bright filament: if it looks harsh or has a dark edge, choose the mild one" ) };
      return { index: 1, miert: L( "jobban látszanak a szálak, és a kép természetes marad", "the filaments show better and the image stays natural" ) };
   }
},
{
   nev: L( "Végső kontraszt", "Final contrast" ),
   adat: "szint",
   mit: L( "Finom S-görbe: sötétebb háttér, fényesebb köd.", "Gentle S-curve: darker background, brighter nebula." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      [ [ 0.90, 0.05 ], [ 0.78, 0.10 ] ].map( ( k, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: i == 0 ? L( "Kicsit mélyebb háttér.", "Slightly darker background." ) : L( "Határozottan mélyebb háttér.", "Clearly darker background." ),
         run: ( win, state ) => {
            // A görbe alsó pontja a kép saját háttérszintjéhez igazodik.
            let m = Math.min( 0.35, Math.max( 0.02, hkMeasure( state.win.mainView.image ).med ) );
            let P = new CurvesTransformation;
            P.K = [ [ 0, 0 ], [ m, m*k[0] ], [ 0.60, 0.60 + k[1] ], [ 1, 1 ] ];
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: ( M, state, variants, results ) => ( state.dust && M.med >= 0.12 && hkFaintKept( M, hkMeasure( results[1].win.mainView.image ) ) > 0.93 )
      ? { index: 1, miert: L( "a kiemelt por a mérés szerint alig sötétedik tőle, a köd viszont jobban kiemelkedik", "according to the measurement the dust you have brought out hardly gets darker, while the nebula stands out more" ) }
      : state.dust
      ? { index: 0, miert: L( "ez a görbe visszasötétítené az előbb kiemelt porfelhőket", "this curve would darken the dust clouds you have just brought out" ) }
      : ( M.med < 0.07 )
      ? { index: 0, miert: L( "a háttér már most is nagyon sötét", "the background is already very dark" ) }
      : ( hkDarkPart( results[2].win.mainView.image ) < HK.sotetresz )
      ? { index: 2, miert: L( "az erősebbnél is alig lesz fekete rész, a köd viszont jobban kiemelkedik. Ha a halvány köd fontosabb, válaszd az enyhét", "even the stronger one leaves hardly any black areas, and the nebula stands out more. If the faint nebulosity matters more, choose the mild one" ) }
      : { index: 1, miert: L( "kicsit mélyebb lesz a háttér, és jobban kiemelkedik a köd", "the background gets slightly darker and the nebula stands out more" ) }
},
{
   nev: L( "Elszíneződés", "Color cast" ),
   mit: L( "SCNR: kiveszi a zöldes és lilás árnyalatot, mielőtt a telítés felerősítené. A „Lila a halvány részekről” egy fényességmaszkkal megvédi a fényes részeket, például a galaxisok rózsaszín csomóit. A „Zöld, és valódi lila” a vörös ködhöz nem nyúl, a többi annak a színét is elvinné.",
           "SCNR: removes the greenish and purplish tint before saturation makes it stronger. “Purple, faint parts” protects the bright parts with a brightness mask, such as the pink regions of galaxies. “Green, and true purple” leaves red nebulae alone; the others would take away their color too." ),
   meres: ( variants, results ) => {
      let z = results.map( r => hkWeakGreen( hkMeasure( r.win.mainView.image ) ) ), a = variants.map( v => v.lila ), pc = v => ( 100*v ).toFixed( 1 ) + "%";
      if ( a.some( q => !q ) )
         return null;
      return () => hkTable( [ L( "zöldes", "green" ), L( "halvány lila", "faint purple" ), L( "fényes lila", "bright purple" ), L( "csomók", "pink" ) ],
                            variants.map( ( v, i ) => [ ( i + 1 ) + ". " + v.nev, pc( z[i] ), pc( a[i].halvany ), pc( a[i].fenyes ), a[0].csomok > HK.gyengelila[3] || a[0].rozsa > HK.halvanyrozsa[1] ? ( 100*a[i].csomok/a[0].csomok ).toFixed( 0 ) + "%" : "-" ] ) );
   },
   variants: () => {
      let green = win => hkSCNR( win, HK.elszin[0] ), purple = win => hkRemovePurple( win, HK.elszin[1] );
      // A maszk mindig a lépés előtti képből készül, így a változatok számai összevethetők.
      let make = ( nev, leiras, f ) => ( { nev: nev, leiras: leiras, run: function( win ) {
         let mask = hkBrightMask( win );
         try
         {
            f( win, mask );
            this.lila = hkWeakPurple( win.mainView.image, mask.mainView.image );
         }
         finally
         {
            hkClose( mask );
         }
      } } );
      return [ make( L( "Változatlan", "Unchanged" ), L( "Marad a jelenlegi kép.", "Keeps the current image." ), hkNoop ),
               make( L( "Zöld kivétele", "Remove green" ), L( "SCNR, mérték: %1", "SCNR, amount: %1", HK.elszin[0].toFixed( 2 ) ), green ),
               make( L( "Lila kivétele", "Remove purple" ), L( "Az egész képről, mérték: %1", "Whole image, amount: %1", HK.elszin[1].toFixed( 2 ) ), purple ),
               make( L( "Mindkettő", "Both" ), L( "Zöld és lila is.", "Green and purple as well." ), win => {
                  green( win );
                  purple( win );
               } ),
               make( L( "Lila a halvány részekről", "Purple, faint parts" ), L( "A fényes részek maradnak.", "Bright parts stay." ), hkFaintPurple ),
               make( L( "Zöld, és halvány lila", "Green, and faint purple" ), L( "Zöld mindenhonnan, lila csak a halvány részekről.", "Green everywhere, purple only in faint parts." ), ( win, mask ) => {
                  green( win );
                  hkFaintPurple( win, mask );
               } ),
               make( L( "Zöld, és valódi lila", "Green, and true purple" ), L( "A vörös köd színe megmarad.", "Keeps the color of red nebulae." ), win => {
                  green( win );
                  hkRemoveTruePurple( win, HK.valodilila[2] );
               } ) ];
   },
   suggest: ( M, state, variants, results ) => {
      let c = hkCast( M ), a = variants[0].lila, green = c.green > HK.szinfolt, purple = c.purple > HK.szinfolt, weak = a.halvany > HK.gyengelila[1];
      if ( !green && !purple && !weak )
         return { index: 0, miert: L( "nincs számottevő zöldes vagy lilás árnyalat", "there is no significant greenish or purplish tint" ) };
      let violet = hkTruePurple( M ), redPart = M.grids[0].filter( ( q, i ) => q - Math.max( M.grids[1][i], M.grids[2][i] ) > HK.vorosfolt[0] ).length/M.grids[0].length;
      if ( !state.dualband && ( ( green && c.teal || c.red ) && violet > HK.valodilila[1] || !( green && c.teal || c.red ) && hkTarget != "galaxis" && hkTarget != "halmaz" && redPart > ( hkTarget == "auto" ? 1 : 0.5 )*HK.vorosfolt[1] && ( purple || weak ) ) )
         return { index: 6, miert: L( "színes köd van a képen, de a kép %1%-a lilás. Ez a zöldet és a valódi lilát veszi ki, a vörös köd színe megmarad. Ha kékeszöld (OIII) köd van a képen, vagy kétsávos szűrővel készült, válaszd a változatlant", "there is colorful nebulosity in the image, but %1% of it is purplish. This removes green and true purple and keeps the color of red nebulae. If there is teal (OIII) nebulosity, or a dual-band filter was used, choose unchanged", ( 100*Math.max( violet, a.halvany ) ).toFixed( 0 ) ) };
      // A háttérpontokban mért zöld biztosan nem a köd színe.
      let image = state.win.mainView.image, points = !state.dualband && hkPointsFit( image ) ? hkPointValues( hkReader( image ), hkPoints.pont ) : [];
      let greenish = points.length ? points.filter( v => v[1] - Math.max( v[0], v[2] ) > HK.zoldhatter[0] ).length/points.length : 0;
      if ( greenish > HK.zoldhatter[1] && ( green && c.teal || c.red ) )
         return { index: 6, miert: L( "színes köd van a képen, de a háttérpontok %1%-a zöldes, és a telítés ezt felerősítené. Ez a zöldet és a valódi lilát veszi ki, a vörös köd színe megmarad. Ha kékeszöld (OIII) köd van a képen, válaszd a változatlant", "there is colorful nebulosity in the image, but %1% of the background points are greenish, and saturation would make that stronger. This removes green and true purple and keeps the color of red nebulae. If there is teal (OIII) nebulosity, choose unchanged", ( 100*greenish ).toFixed( 0 ) ) };
      if ( state.dualband || green && c.teal || c.red )
         return { index: 0, miert: state.dualband ? L( "vörös vagy kékeszöld köd van a képen, és ez a lépés annak a színét is elvinné. Ha a háttér foltjai zavarnak, nézd meg a többit is", "there is red or teal nebulosity in the image, and this step would take away its color as well. If the patches in the background bother you, look at the others too" )
            : L( "vörös vagy kékeszöld köd van a képen, és ez a lépés annak a színét is elvinné. Ha viszont a kék reflexiós köd türkiznek látszik, a „Zöld kivétele” visszaadja a kékjét", "there is red or teal nebulosity in the image, and this step would take away its color as well. But if a blue reflection nebula looks teal, “Remove green” brings back its blue" ) };
      // Ha a fényes részeken rózsaszín csomók vannak, azok maradjanak meg.
      let knots = a.fenyes <= HK.gyengelila[2] && ( a.csomok > HK.gyengelila[3] || a.rozsa > HK.halvanyrozsa[1] );
      if ( green && purple && knots )
         return { index: 5, miert: L( "a kép %1%-a zöldes, %2%-a lilás, a fényes részeken viszont rózsaszín csomók is vannak. Ez a zöldet mindenhonnan kiveszi, a lilát csak a halvány részekről", "%1% of the image is greenish and %2% purplish, but there are pink knots in the bright parts. This removes green everywhere and purple only in the faint parts", ( 100*c.green ).toFixed( 0 ), ( 100*c.purple ).toFixed( 0 ) ) };
      if ( green )
         return { index: purple ? 3 : 1,
                  miert: L( "a kép %1%-a zöldes, %2%-a lilás, és a telítés ezt tovább erősítené", "%1% of the image is greenish and %2% purplish, and saturation would make this stronger", ( 100*c.green ).toFixed( 0 ), ( 100*c.purple ).toFixed( 0 ) ) };
      let rest = c.teal || !results[2] ? 0 : hkWeakGreen( hkMeasure( results[2].win.mainView.image ) );
      if ( rest > HK.gyengezold[1] && knots )
         return { index: 5, miert: L( "a halvány részek %1%-a lilás, és a lila kivétele után %2%-a enyhén zöldes maradna. A fényes részek rózsaszín csomóit ez meghagyja", "%1% of the image is purplish in the faint parts, and after removing the purple %2% would stay slightly greenish. This keeps the pink knots in the bright parts", ( 100*a.halvany ).toFixed( 0 ), ( 100*rest ).toFixed( 0 ) ) };
      if ( rest > HK.gyengezold[1] && ( a.fenyes > HK.gyengelila[2] || a.csomok <= HK.gyengelila[3] ) )
         return { index: 3, miert: L( "a kép %1%-a lilás, és a lila kivétele után %2%-a enyhén zöldes maradna. Ez mindkettőt kiveszi", "%1% of the image is purplish, and after removing the purple %2% would stay slightly greenish. This removes both", ( 100*( a.halvany + a.fenyes ) ).toFixed( 0 ), ( 100*rest ).toFixed( 0 ) ) };
      if ( a.fenyes > HK.gyengelila[2] )
         return { index: 2, miert: L( "a kép %1%-a a halvány, további %2%-a a fényes részeken lilás, ezért az egész képről érdemes kivenni. Ha galaxist fotóztál, nézd meg az utolsót is", "%1% of the image is purplish in the faint parts and another %2% in the bright parts, so it is worth removing everywhere. For a galaxy, look at the last one too", ( 100*a.halvany ).toFixed( 0 ), ( 100*a.fenyes ).toFixed( 0 ) ) };
      // Rózsaszín nélkül nincs mit védeni, és a maszk miatt a fényes részek lilásabbak maradnának a halványaknál.
      if ( !knots )
         return { index: 2, miert: L( "a halvány részeken a kép %1%-a lilás árnyalatú, és a telítés ezt felerősítené. A fényes részeken nincs rózsaszín, amit védeni kellene, így a kép árnyalata egységes marad", "%1% of the image has a purplish tint in the faint parts, and saturation would make it stronger. There is no pink in the bright parts to protect, and this keeps the hue uniform", ( 100*a.halvany ).toFixed( 0 ) ) };
      return { index: 4, miert: L( "a halvány részeken a kép %1%-a lilás árnyalatú, és a telítés ezt felerősítené. A fényes részekhez ez nem nyúl", "%1% of the image has a purplish tint in the faint parts, and saturation would make it stronger. This leaves the bright parts alone", ( 100*a.halvany ).toFixed( 0 ) ) };
   }
},
{
   nev: L( "Telítettség", "Saturation" ),
   adat: "szin",
   mit: L( "CurvesTransformation: élénkebb színek a ködben vagy a galaxisban.", "CurvesTransformation: stronger colors in the nebula or galaxy." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.szin.map( ( y, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Erősebb", "Stronger" ), L( "Nagyon élénk", "Very vivid" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: [ L( "Kicsit élénkebb színek.", "Slightly stronger colors." ), L( "Határozottan élénkebb színek.", "Clearly stronger colors." ) ][i] || L( "A háttér foltjai is erősödhetnek.", "Patches in the background may get stronger too." ),
         run: win => {
            let P = new CurvesTransformation;
            P.S = [ [ 0, 0 ], [ 0.50, y ], [ 1, 1 ] ];
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: ( M, state, variants, results ) => {
      if ( hkTarget == "halmaz" && state.stars )
         return { index: 0, miert: L( "csillagok nélkül itt csak a háttér színfoltjai erősödnének. A halmaz csillagainak színét az utolsó lépés emeli ki", "without the stars, only the color blotches of the background would get stronger. The last step brings out the colors of the cluster stars" ) };
      let A = hkMeasure( results[2].win.mainView.image ), c = hkCast( A ), patches = hkColorPatches( A );
      let pale = c.green + c.purple < HK.szinfolt && A.magenta < HK.szinfolt && hkChroma( A ) < 0.03;
      if ( pale && patches >= HK.foltos )
         return { index: 1, miert: L( "visszahozza a nyújtástól kifakult színeket. Az erősebb már foltossá tenné a hátteret (%1%)", "this brings back the colors washed out by the stretch. The stronger one would make the background patchy (%1%)", ( 100*patches ).toFixed( 1 ) ) };
      if ( pale )
         return { index: 2, miert: L( "halványak a színek, és az erősebb telítés sem teszi foltossá a hátteret", "the colors are pale, and even the stronger saturation does not make the background patchy" ) };
      return { index: 1, miert: L( "a nyújtás kifakítja a színeket, ez visszahozza őket, és még természetes marad", "the stretch washes out the colors; this brings them back and still looks natural" ) };
   }
},
{
   nev: L( "Háttér színe maszkkal", "Background color with a mask" ),
   mit: L( "Egy maszk védi a ködöt vagy a galaxist, és csak a háttér színessége csökken, így eltűnnek a színfoltjai. Az „Enyhe”, „Közepes” és „Erős” maszkja a fényesség szerint készül, sötét hátterű képhez. A „magasabb küszöb” kis célponthoz, például galaxishoz való. A „Gyenge színek” ott veszi vissza a színt, ahol az gyenge, ezért poros, képet kitöltő ködnél is használható. A leválasztott csillagokat nem érinti.",
           "A mask protects the nebula or galaxy, and only the background loses color, so its color patches disappear. The mask of “Mild”, “Medium” and “Strong” follows brightness, for images with a dark background. “Higher threshold” is for small targets such as galaxies. “Weak colors” reduces color where it is weak, so it also works for dusty nebulae that fill the frame. Separated stars are not affected." ),
   meres: variants => {
      let a = variants.map( v => v.szinek );
      if ( a.some( c => !c ) )
         return null;
      return () => hkTable( [ L( "halvány foltok", "faint patches" ), L( "színes háttér", "colored background" ), L( "célpont színe", "target color" ), L( "fényes rész színe", "bright color" ) ],
                            variants.map( ( v, i ) => [ ( i + 1 ) + ". " + v.nev, ( 100*a[i].folt ).toFixed( 1 ) + "%", ( 100*a[i].kozep ).toFixed( 1 ) + "%" ].concat( [ "targy", "fenyes" ].map( k => a[0][k] > 0 ? ( 100*a[i][k]/a[0][k] ).toFixed( 0 ) + "%" : "-" ) ) ) )
                    .concat( [ String( L( "Halvány átmenet a kép %1%-án.", "Faint transition on %1% of the image.", ( 100*a[0].derenges ).toFixed( 0 ) ) ) ] );
   },
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: function( win ) { this.szinek = hkMaskedBackground( win, 1 ); } } ].concat(
      HK.hattertelites.map( ( y, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "A háttér színének %1%-a marad.", "Keeps %1% of the background color.", ( 100*y ).toFixed( 0 ) ),
         run: function( win ) { this.szinek = hkMaskedBackground( win, y ); }
      } ) ) ).concat( HK.szinmaszk.marad.map( ( y, i ) => ( {
         nev: i == 0 ? L( "Gyenge színek, enyhe", "Weak colors, mild" ) : L( "Gyenge színek, erős", "Weak colors, strong" ),
         leiras: i == 0 ? L( "A gyenge színek %1%-a marad.", "Keeps %1% of weak colors.", ( 100*y ).toFixed( 0 ) )
                        : L( "%1% marad. Az élénkebb foltok kitűnhetnek.", "Keeps %1%. Vivid patches may stand out.", ( 100*y ).toFixed( 0 ) ),
         run: function( win ) { this.szinek = hkMaskedBackground( win, y, true ); }
      } ) ) ).concat( [ {
         nev: L( "Erős, magasabb küszöb", "Strong, higher threshold" ),
         leiras: L( "A háttérnél kicsit világosabb foltokat is eléri.", "Also reaches patches slightly above the background." ),
         run: function( win ) { this.szinek = hkMaskedBackground( win, HK.hattertelites[HK.hattertelites.length-1], false, true ); }
      } ] ),
   suggest: ( M, state, variants ) => !state.dust && hkSmallTarget( M ) && variants[2].szinek.kozep > HK.kozepfolt[1] && variants[6].szinek.kozep < 0.5*variants[2].szinek.kozep
      ? variants[3].szinek.kozep < 2*HK.kozepfolt[1] && variants[3].szinek.targy > 1.1*variants[6].szinek.targy
      ? { index: 3, miert: L( "a célpont kicsi, és ez már szinte minden színfoltot eltüntet a háttérből (%1% helyett %2% marad). A magasabb küszöb alig tenne hozzá, de a célpont halvány széléből is elvenné a színt", "the target is small, and this already removes almost all color patches from the background (%2% remains instead of %1%). The higher threshold would add little, but would also take color from the faint outskirts of the target", ( 100*variants[0].szinek.kozep ).toFixed( 1 ), ( 100*variants[3].szinek.kozep ).toFixed( 1 ) ) }
      : { index: 6, miert: L( "a célpont kicsi, és a háttérnél kicsit világosabb részeken is vannak színfoltok (a kép %1%-án), amelyeket a többi változat ködnek venne. Cserébe a célpont leghalványabb széle is szürkébb lesz", "the target is small, and there are color patches slightly above the background too (%1% of the image), which the other variants would take for nebulosity. In return the faintest outskirts of the target also turn greyer", ( 100*variants[0].szinek.kozep ).toFixed( 1 ) ) }
      : variants[0].szinek.folt >= HK.foltos && variants[4].szinek.folt < 0.85*variants[0].szinek.folt && ( state.dust || hkFilled( M ) > HK.kitolt || variants[0].szinek.derenges > HK.derenges )
      ? { index: 4, miert: L( "a halvány részek színe foltos (%1%), a fényesség szerinti maszk pedig itt a por színét vinné el, vagy alig érné el a foltokat. Ez csak a gyenge színeket tompítja. Ha a halvány por színe fontosabb, válaszd a változatlant", "the color of the faint parts is patchy (%1%), and the brightness mask would take away the color of the dust or hardly reach the patches here. This only softens weak colors. If the color of faint dust matters more, choose the unchanged one", ( 100*variants[0].szinek.folt ).toFixed( 1 ) ) }
      : state.dust
      ? { index: 0, miert: L( "korábban kiemelted a port, ez pedig a színét venné el", "you brought out the dust earlier, and this would take away its color" ) }
      : hkFilled( M ) > HK.kitolt
      ? { index: 0, miert: L( "a célpont a kép nagy részét kitölti, így alig van valódi háttér, és a halvány részek színe veszne el", "the target fills much of the frame, so there is hardly any real background, and faint parts would lose their color" ) }
      : variants[0].szinek.derenges > HK.derenges
      ? { index: 0, miert: L( "a célpont körül nagy területen halvány derengés van. Ez por vagy halvány köd is lehet, és a színe veszne el", "there is a faint glow over a large area around the target. It may be dust or faint nebulosity, which would lose its color" ) }
      : variants[0].szinek.hatter < HK.hatterfolt
      ? { index: 0, miert: L( "a háttér színe egyenletes, nincs mit kivenni", "the background color is even, so there is nothing to remove" ) }
      : { index: 2, miert: L( "a háttér színfoltos, és ez nagyrészt eltünteti a foltokat, de a célpont színe megmarad. Nézd meg a halvány külső részeket is", "the background has color patches, and this removes most of them while the target keeps its color. Check the faint outer parts too" ) }
},
{
   nev: L( "Utolsó zajszűrés", "Final noise reduction" ),
   adat: "zaj",
   mixed: true,
   mit: L( "NoiseXTerminator a kész, nyújtott képen.", "NoiseXTerminator on the finished, stretched image." ),
   crop: true,
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.vegsoZaj.map( ( d, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "Mérték: %1", "Amount: %1", d.toFixed( 2 ) ),
         run: win => hkNoiseX( win, d )
      } ) ) ),
   suggest: ( M, state, variants, results ) => {
      // Amennyit a legerősebb változat kivenne, annyi a zaj.
      let noise = hkRemoved( results[0].win.mainView.image, results[results.length - 1].win.mainView.image );
      if ( noise > HK.zajhatar )
         return { index: 2, miert: L( "maradt még látható szemcse, az enyhe ezt nem venné ki. Ha a sötét felhők viaszosnak látszanak, válaszd az enyhét", "some grain is still visible, and the mild one would not remove it. If the dark clouds look waxy, choose the mild one" ) };
      return { index: 1, miert: L( "alig maradt zaj, csak egy leheletnyi kell", "little noise is left, only a touch is needed" ) };
   }
},
{
   nev: L( "Csillagok visszatétele", "Star recombination" ),
   adat: "csillag",
   mit: L( "A csillagok visszakerülnek a ködre.", "Puts the stars back onto the nebula." ),
   needsStars: true,
   variants: () => HK.csillag.map( ( k, i ) => ( {
      nev: [ L( "Halvány", "Faint" ), L( "Visszafogott", "Restrained" ), L( "Közepes", "Medium" ), L( "Teltebb", "Fuller" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: [ L( "Kevés csillag, a köd uralja a képet.", "Few stars; the nebula dominates." ),
                L( "A ködé a főszerep.", "The nebula takes the lead." ),
                L( "Kiegyensúlyozott.", "Balanced." ),
                L( "Sok és fényes csillag.", "Many bright stars." ) ][i] || "",
      run: ( win, state, result ) => {
         hkAddStars( win, state, k );
         result.starK = k;
      }
   } ) ),
   suggest: () => ( { index: 1, miert: L( "a csillagok megmaradnak, de nem nyomják el a ködöt. Sűrű csillagmezőnél próbáld a halványat is", "the stars remain but do not overpower the nebula. In dense star fields, try the faint one too" ) } )
},
{
   nev: L( "Csillagok színe", "Star color" ),
   mit: L( "A nyújtás kifehéríti a csillagokat. Ez a választott mennyiségű csillagot élénkebb színnel, a lila színhiba nélkül teszi vissza; a köd nem változik.", "The stretch turns the stars white. This puts back the same amount of stars with stronger colors and without the purple cast; the nebula does not change." ),
   meres: variants => {
      if ( !variants.some( v => v.csillagok ) )
         return null;
      let cell = k => v => v.csillagok ? ( 100*v.csillagok[k] ).toFixed( 1 ) + "%" : "-";
      return () => hkTable( [ L( "csillagok színessége", "star color" ), L( "lilás csillagpontok", "purplish star pixels" ) ],
                            variants.map( ( v, i ) => [ ( i + 1 ) + ". " + v.nev, cell( "szin" )( v ), cell( "lila" )( v ) ] ) );
   },
   when: state => state.starsBack && state.starless != null && state.stars != null && state.starK > 0,
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: function( win, state ) { this.csillagok = hkStarColors( win.mainView.image, state.starless.mainView.image ); } } ].concat(
      HK.csillagszin.map( ( y, i ) => ( {
         nev: i == 0 ? L( "Élénkebb", "More vivid" ) : L( "Erős színek", "Strong colors" ),
         leiras: i == 0 ? L( "Láthatóbb sárga, narancs és kék csillagok.", "Yellow, orange and blue stars show better." ) : L( "Határozott csillagszínek.", "Pronounced star colors." ),
         run: function( win, state )
         {
            hkCopyPixels( state.starless, win );
            hkAddStars( win, state, state.starK, y );
            this.csillagok = hkStarColors( win.mainView.image, state.starless.mainView.image );
         }
      } ) ) ),
   suggest: ( M, state, variants ) => state.dualband
      ? { index: 0, miert: L( "kétsávos szűrővel a csillagok színe nem valódi, kiemelni sem érdemes", "with a dual-band filter the star colors are not real, so there is no point in enhancing them" ) }
      : ( variants[2].csillagok && variants[2].csillagok.lila < HK.lilacsillag )
      ? { index: 2, miert: L( "a csillagok sárga és kék színe így látszik jól, és alig lesz köztük lilás (%1%). Nagyítsd ki: ha színes szegélyt látsz rajtuk, válaszd az élénkebbet", "this shows the yellow and blue of the stars well, and hardly any turn purplish (%1%). Zoom in: if you see colored fringes on them, choose the more vivid one", ( 100*variants[2].csillagok.lila ).toFixed( 1 ) ) }
      : { index: 1, miert: L( "visszajön a csillagok sárga és kék színe. Nagyítsd ki: ha színes szegélyt látsz rajtuk, válaszd a változatlant", "this brings back the yellow and blue of the stars. Zoom in: if you see colored fringes on them, choose unchanged" ) }
}
];

// A csillagkép külön nyújtást kap, és az SCNR kiveszi belőle a zöldes udvart.
// saturation: a csillagok telítettségi görbéjének közepe; ha hiányzik, a színük nem változik.
// Az erősítés előtt a lila is kikerül, mert az nem valódi csillagszín, és a telítés csak feltűnőbbé tenné.
function hkAddStars( win, state, k, saturation )
{
   let s = hkClone( state.stars, "HK_csillag_nyujtott" );
   try
   {
      hkApplyStretch( s, { c0: [ 0, 0, 0 ], m: hkStarMidtones( state.stretch.m, k ) } );
      hkSCNR( s, 1.00 );
      if ( saturation )
      {
         hkRemovePurple( s, HK.csillaglila );
         let P = new CurvesTransformation;
         P.S = [ [ 0, 0 ], [ 0.50, saturation ], [ 1, 1 ] ];
         hkExecute( P, s );
      }
      hkPixelMath( win, "1 - (1 - " + win.mainView.id + ")*(1 - " + s.mainView.id + ")" );
   }
   finally
   {
      hkClose( s );
   }
}

// A csillagok fényessége k-szor kisebb arányban emelkedik, mint a ködé. Így a
// változatok akkor is eltérnek egymástól, ha a köd csak gyenge nyújtást kapott.
function hkStarMidtones( m, k )
{
   let odds = k*m/( 1 - m );
   return Math.min( 0.95, odds/( 1 + odds ) );
}

function hkSNR( M )
{
   return ( M.p95 - M.p05 )/M.noise;
}

// degree: 1 = egyenletes lejtés, 2 = ívelt átmenet, 0 = a teljes modell.
function hkGC( degree )
{
   let P = new GradientCorrection;
   P.scale = 5;
   P.smoothness = 0.4;
   P.protection = true;
   P.protectionThreshold = 0.10;
   P.protectionAmount = 0.50;
   P.automaticConvergence = false;
   P.useSimplification = degree > 0;
   P.simplificationDegree = Math.max( 1, degree );
   P.generateGradientModel = false;
   return P;
}

// A színzaj erősebb szűrést kap, mint a fényességzaj.
function hkNoiseX( win, denoise )
{
   hkExecute( hkSet( new NoiseXTerminator, {
      enable_color_separation: true,
      enable_frequency_separation: false,
      denoise: denoise,
      denoise_intensity: denoise,
      denoise_color: Math.min( 1, denoise + 0.15 ),
      iterations: 2
   } ), win );
}

function hkSCNR( win, amount )
{
   let P = new SCNR;
   P.amount = amount;
   if ( SCNR.AverageNeutral !== undefined )
      P.protectionMethod = SCNR.AverageNeutral;
   if ( SCNR.Green !== undefined )
      P.colorToRemove = SCNR.Green;
   P.preserveLightness = true;
   hkExecute( P, win );
}

// A kép mekkora részén van a háttérnél érezhetően fényesebb célpont?
function hkFilled( M )
{
   if ( hkTarget == "kitolt" )
      return 1;   // ezt te mondtad meg; a mérés a sötét porral teli képnél tévedhet
   let low = hkQuantile( hkSort( M.grid.slice() ), 0.05 );
   return M.grid.filter( v => v > 1.5*low + 0.01 ).length/M.grid.length;
}

function hkBlur( win, sigma )
{
   let P = new Convolution;
   P.mode = Convolution.Parametric;
   P.sigma = sigma;
   P.shape = 2;
   P.aspectRatio = 1;
   P.rotationAngle = 0;
   hkExecute( P, win );
}

// Maszk a kép fényességéből: a köd, a galaxis (és a képen maradt csillag) fehér, a háttér fekete.
function hkObjectMask( win )
{
   let img = win.mainView.image, c = win.mainView.id, K = new ImageWindow( img.width, img.height, 1, 32, true, false, "HK_maszk" );
   hkWindows.push( K );
   try
   {
      hkPixelMath( K, "(" + c + "[0] + " + c + "[1] + " + c + "[2])/3" );
      hkBlur( K, HK.maszkSimit[0] );   // a szemcse ne látszódjon a maszkban
      let M = hkMeasure( K.mainView.image ), noise = Math.max( 0.002, ( M.med - M.p05 )/1.645 );
      let low = M.med + HK.maszk[0]*noise, high = M.med + HK.maszk[1]*noise;
      if ( hkFilled( M ) > HK.kitolt )
      {
         // Itt a kép közepes fényessége már a ködé, ezért csak a legsötétebb rész számít háttérnek.
         low = M.p05 + 0.005;
         high = M.p05 + 0.025;
      }
      hkPixelMath( K, "min(1, max(0, (" + K.mainView.id + " - " + low.toFixed( 6 ) + ")/" + ( high - low ).toFixed( 6 ) + "))" );
      hkBlur( K, HK.maszkSimit[1] );
      return K;
   }
   catch ( e )
   {
      hkClose( K );
      throw e;
   }
}

// A kép háttere a maszkon kívül ennyi részére veszíti el a színét; keep = 1: csak mérés.
// A visszaadott érték: { hatter: a háttér színeltérése, targy: a célpont színessége, derenges: a halvány átmenet aránya }.
function hkMaskedBackground( win, keep, byColor, high )
{
   let mask = hkObjectMask( win ), bright = hkBrightMask( win ), mid = hkBrightMask( win, HK.magasmaszk ), pale = null, own = null;
   try
   {
      if ( keep < 1 )
      {
         if ( byColor )
            own = hkColorMask( win );
         else if ( high )
            own = hkBrightMask( win, HK.magasmaszk );
         pale = hkClone( win, "HK_halvany" );
         let P = new CurvesTransformation;
         P.S = [ [ 0, 0 ], [ 1, keep ] ];
         hkExecute( P, pale );
         let m = ( own || mask ).mainView.id + "[0]";
         hkPixelMath( win, win.mainView.id + "*" + m + " + " + pale.mainView.id + "*(1 - " + m + ")" );
      }
      return Object.assign( hkMaskColors( win.mainView.image, mask.mainView.image ),
                            { derenges: hkMaskFaint( mask.mainView.image ), kozep: hkMidPatches( win.mainView.image, mid.mainView.image ), folt: hkColorPatches( hkMeasure( win.mainView.image ) ),
                              fenyes: hkMaskColors( win.mainView.image, bright.mainView.image ).targy } );
   }
   finally
   {
      hkClose( pale );
      hkClose( own );
      hkClose( mid );
      hkClose( bright );
      hkClose( mask );
   }
}

// Maszk a kép színessége szerint: ahol a simított szín erős (köd, barna por) vagy a kép fényes, ott fehér,
// ahol gyenge, ott a háttér színfoltjai vannak, és fekete.
function hkColorMask( win )
{
   let img = win.mainView.image, side = Math.min( img.width, img.height ), q = HK.szinmaszk, soft = null, bright = null;
   let K = new ImageWindow( img.width, img.height, 1, 32, true, false, "HK_szinmaszk" );
   hkWindows.push( K );
   try
   {
      soft = hkClone( win, "HK_simitott" );
      hkBlur( soft, Math.max( 2, q.simit[0]*side ) );
      bright = hkBrightMask( win );
      let c = soft.mainView.id, k = K.mainView.id, ch = "(" + c + "[0], " + c + "[1], " + c + "[2])";
      hkPixelMath( K, "max" + ch + " - min" + ch );
      hkBlur( K, Math.max( 2, q.simit[1]*side ) );
      hkPixelMath( K, "max(" + bright.mainView.id + ", min(1, max(0, (" + k + " - " + q.hatar[0].toFixed( 6 ) + ")/" + ( q.hatar[1] - q.hatar[0] ).toFixed( 6 ) + ")))" );
      return K;
   }
   catch ( e )
   {
      hkClose( K );
      throw e;
   }
   finally
   {
      hkClose( soft );
      hkClose( bright );
   }
}

// A háttérnél kicsit világosabb, de a célpontnál halványabb színes mezők aránya.
function hkMidPatches( image, mask )
{
   image = hkReader( image );
   mask = hkReader( mask );
   let W = image.width, H = image.height, G = 64, step = Math.max( 1, Math.floor( Math.sqrt( W*H/250000 ) ) ), t = [], m = [];
   for ( let i = 0; i < G*G; ++i )
   {
      t.push( [ [], [], [] ] );
      m.push( 0 );
   }
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
      {
         let i = Math.floor( y*G/H )*G + Math.floor( x*G/W );
         for ( let k = 0; k < 3; ++k )
            t[i][k].push( image.sample( x, y, k ) );
         m[i] += mask.sample( x, y, 0 );
      }
   return t.filter( ( q, i ) => {
      if ( !q[0].length || m[i]/q[0].length > 0.5 )
         return false;
      let c = q.map( a => hkQuantile( hkSort( a ), 0.5 ) );
      return Math.max( c[0], c[1], c[2] ) - Math.min( c[0], c[1], c[2] ) > HK.kozepfolt[0];
   } ).length/( G*G );
}

// A maszk mekkora része se nem fekete, se nem fehér?
function hkMaskFaint( mask )
{
   mask = hkReader( mask );
   let W = mask.width, H = mask.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/60000 ) ) ), n = 0, part = 0;
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
      {
         let q = mask.sample( x, y, 0 );
         ++n;
         if ( q > 0.05 && q < 0.95 )
            ++part;
      }
   return part/n;
}

function hkMaskColors( image, mask )
{
   image = hkReader( image );
   mask = hkReader( mask );
   let W = image.width, H = image.height, G = 16, step = Math.max( 1, Math.floor( Math.sqrt( W*H/150000 ) ) );
   let tiles = [], n = 0, sum = 0;
   for ( let i = 0; i < G*G; ++i )
      tiles.push( [ [], [] ] );
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
      {
         let q = mask.sample( x, y, 0 );
         if ( q > 0.05 && q < 0.5 )
            continue;
         let v = [ 0, 1, 2 ].map( k => image.sample( x, y, k ) );
         if ( q >= 0.5 )
         {
            ++n;
            sum += Math.max( v[0], v[1], v[2] ) - Math.min( v[0], v[1], v[2] );
            continue;
         }
         let t = tiles[ Math.floor( y*G/H )*G + Math.floor( x*G/W ) ];
         t[0].push( v[0] - v[2] );
         t[1].push( v[1] - ( v[0] + v[2] )/2 );
      }
   // Mezőnkénti mediánok szórása, így a zaj nem számít foltnak.
   let used = tiles.filter( t => t[0].length >= 20 ), total = 0;
   for ( let k of [ 0, 1 ] )
   {
      let v = used.map( t => hkQuantile( hkSort( t[k] ), 0.5 ) ), mean = v.reduce( ( a, b ) => a + b, 0 )/Math.max( 1, v.length );
      total += v.reduce( ( a, b ) => a + ( b - mean )*( b - mean ), 0 )/Math.max( 1, v.length );
   }
   return { hatter: Math.sqrt( total ), targy: n ? sum/n : 0 };
}

// Maszk, amely csak a fényes részeket védi: a galaxis karjait és magját, a köd fényes részét, a hidrogénes csomókat.
function hkBrightMask( win, limits )
{
   let img = win.mainView.image, c = win.mainView.id, K = new ImageWindow( img.width, img.height, 1, 32, true, false, "HK_maszk" );
   hkWindows.push( K );
   try
   {
      hkPixelMath( K, img.numberOfChannels < 3 ? c : "(" + c + "[0] + " + c + "[1] + " + c + "[2])/3" );
      hkBlur( K, HK.maszkSimit[0] );
      limits = limits || HK.lilamaszk;
      let low = hkMeasure( K.mainView.image ).med + limits[0], range = limits[1] - limits[0];
      hkPixelMath( K, "min(1, max(0, (" + K.mainView.id + " - " + low.toFixed( 6 ) + ")/" + range.toFixed( 6 ) + "))" );
      hkBlur( K, HK.maszkSimit[0] );
      return K;
   }
   catch ( e )
   {
      hkClose( K );
      throw e;
   }
}

// A lila kivétele a színes képről úgy, hogy a maszk fényes része változatlan marad.
function hkFaintPurple( win, mask )
{
   let clean = hkClone( win, "HK_lilatlan" );
   try
   {
      hkRemovePurple( clean, HK.csillaglila );
      let m = mask.mainView.id + "[0]";
      hkPixelMath( win, win.mainView.id + "*" + m + " + " + clean.mainView.id + "*(1 - " + m + ")" );
   }
   finally
   {
      hkClose( clean );
   }
}

// Gyenge lila: hol marad el a zöld a vörös és a kék átlagától? A tiszta kék és a tiszta vörös nem számít.
// halvany, fenyes: a lilás mezők aránya a maszk szerint halvány, illetve fényes részeken; csomok: a fényes részek lilája.
function hkWeakPurple( image, mask )
{
   image = hkReader( image );
   mask = hkReader( mask );
   let W = image.width, H = image.height, G = 32, step = Math.max( 1, Math.floor( Math.sqrt( W*H/250000 ) ) ), faint = [], bright = [], pink = 0, strong = 0, n = 0;
   for ( let i = 0; i < G*G; ++i )
   {
      faint.push( [ [], [], [] ] );
      bright.push( [ [], [], [] ] );
   }
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
      {
         let v = [ 0, 1, 2 ].map( k => image.sample( x, y, k ) ), high = mask.sample( x, y, 0 ) >= 0.5;
         let t = ( high ? bright : faint )[ Math.floor( y*G/H )*G + Math.floor( x*G/W ) ];
         for ( let k = 0; k < 3; ++k )
            t[k].push( v[k] );
         if ( high )
         {
            ++n;
            pink += Math.max( 0, Math.min( v[0], v[2] ) - v[1] );
            if ( Math.min( v[0], v[2] ) - v[1] > HK.halvanyrozsa[0] )
               ++strong;
         }
      }
   let part = tiles => tiles.filter( t => {
      if ( t[0].length < 20 )
         return false;
      let c = t.map( q => hkQuantile( hkSort( q ), 0.5 ) ), d = ( c[0] + c[2] )/2 - c[1];
      return d > HK.gyengelila[0] && Math.abs( c[0] - c[2] ) < 3*d;
   } ).length/( G*G );
   return { halvany: part( faint ), fenyes: part( bright ), csomok: n ? pink/n : 0, rozsa: n ? strong/n : 0 };
}

// A lila a zöld kiegészítő színe: az invertált képen az SCNR a lilát veszi ki.
function hkRemovePurple( win, amount )
{
   hkExecute( new Invert, win );
   hkSCNR( win, amount );
   hkExecute( new Invert, win );
}

// Görbe a PixInsight saját adatbázisából, név szerint. Nem talált név: null.
function hkLibraryCurve( fileName, name )
{
   let dir = System.getEnvironmentVariable( "PXI_LIBRARYDIR" );
   if ( !dir || !File.exists( dir + "/" + fileName ) )
      return null;
   for ( let tag of File.readTextFile( dir + "/" + fileName ).matchAll( /<[A-Za-z][^>]*>/g ) )
      if ( tag[0].indexOf( ' name="' + name + '"' ) >= 0 )
      {
         let data = / data="([^"]+)"/.exec( tag[0] );
         if ( data )
            return data[1];
      }
   return null;
}

function hkLogText( data )
{
   if ( data == null )
      return "";
   let usable = t => typeof t == "string" && /f_R\s*:/.test( t );
   let ways = [
      () => String( data ),
      () => {
         let t = "";
         for ( let i = 0; i < data.length; ++i )
            t += String.fromCharCode( typeof data.at == "function" ? data.at( i ) : data[i] );
         return t;
      },
      () => {
         let path = File.systemTempDirectory + "/GuidedOSCProcessing_spcc.log";
         let f = new File;
         f.createForWriting( path );
         f.write( data );
         f.close();
         let t = File.readTextFile( path );
         File.remove( path );
         return t;
      }
   ];
   for ( let w of ways )
      try
      {
         let t = w();
         if ( usable( t ) )
            return t;
      }
      catch ( e )
      {
         // Jöhet a következő módszer.
      }
   return "";
}

// Az SPCC akkor is lefuthat, ha rossz csillagokat párosított össze. Ezt az
// illesztett színfüggvények szórása mutatja: jó párosításnál kicsi, és a
// meredekség pozitív. Kétsávos módban a zöld és a kék csatorna is OIII, ezért ott
// a B/G illesztés mindig vízszintes; csak az R/G számít.
// Eredmény: { bad, sigma }; a sigma null, ha a napló nem olvasható.
function hkReadSPCC( log, snr, dualband )
{
   let fit = {};
   for ( let m of log.matchAll( /f_([RB])\s*:\s*[RB]\/G\s*=\s*([-+][\d.eE+-]+)\*[^,\n]*,\s*sigma\s*=\s*([\d.eE+-]+)/g ) )
      fit[m[1]] = { slope: parseFloat( m[2] ), sigma: parseFloat( m[3] ) };
   if ( !fit.R || !fit.B )   // csak a szokásos küszöb eredményét fogadjuk el
      return { bad: snr < 40, sigma: null };
   let good = f => f.slope > 0.01 && f.sigma < HK.spccSzoras;
   return { bad: !( good( fit.R ) && ( dualband || good( fit.B ) ) ), sigma: fit.R.sigma };
}

// Az SPCC-hez kell az asztrometriai megoldás. A másolása lassú lehet, ezért egyetlen külön ablak kapja meg,
// és mindkét SPCC-változat azon fut; az eredményből csak a képpontok kerülnek át.
var hkOriginal = null, hkSolved = null;

function hkCopyPixels( from, to )
{
   to.mainView.beginProcess( UndoFlag.NoSwapFile );
   to.mainView.image.assign( from.mainView.image );
   to.mainView.endProcess();
}

function hkSPCC( win, dualband )
{
   if ( !hkSolved )
   {
      let start = Date.now();
      console.noteln( "<end><cbr>* " + L( "Az asztrometriai megoldás előkészítése az SPCC-hez. Ez eltarthat egy ideig...", "Preparing the astrometric solution for SPCC. This may take a while..." ) );
      console.flush();
      CoreApplication.processEvents();
      let solved = hkClone( hkOriginal, "HK_spcc" );
      solved.copyAstrometricSolution( hkOriginal );
      hkSolved = solved;
      console.writeln( "  " + L( "Elkészült: %1 s", "Done: %1 s", ( ( Date.now() - start )/1000 ).toFixed( 1 ) ) );
   }
   hkCopyPixels( win, hkSolved );
   let sigma = hkRunSPCC( hkSolved, dualband );
   hkCopyPixels( hkSolved, win );
   return sigma;
}

function hkRunSPCC( win, dualband )
{
   let P = new SpectrophotometricColorCalibration;
   P.applyCalibration = true;
   P.narrowbandMode = dualband;
   P.narrowbandOptimizeStars = false;
   if ( dualband )
   {
      P.redFilterWavelength = 656.3;    // H-alfa
      P.greenFilterWavelength = 500.7;  // OIII
      P.blueFilterWavelength = 500.7;   // OIII
      P.redFilterBandwidth = P.greenFilterBandwidth = P.blueFilterBandwidth = HK.dualband;
   }
   else
   {
      let c = HK.spccSzurok.map( n => hkLibraryCurve( "filters.xspd", n ) );
      let qe = hkLibraryCurve( "filters.xspd", "Ideal QE curve" );
      if ( c.indexOf( null ) >= 0 || qe == null )
         throw new Error( L( "Az SPCC szűrőgörbéit nem találom a PixInsight adatbázisában.", "Cannot find the SPCC filter curves in the PixInsight database." ) );
      P.redFilterTrCurve = c[0];
      P.redFilterName = HK.spccSzurok[0];
      P.greenFilterTrCurve = c[1];
      P.greenFilterName = HK.spccSzurok[1];
      P.blueFilterTrCurve = c[2];
      P.blueFilterName = HK.spccSzurok[2];
      P.deviceQECurve = qe;             // a színes szenzor görbéi már tartalmazzák a QE-t
      P.deviceQECurveName = "Ideal QE curve";
   }
   // Fehér: átlagos spirálgalaxis, ha a görbéje elérhető; különben egyenletes fotonfluxus.
   let white = hkLibraryCurve( "white-references.xspd", "Average Spiral Galaxy" );
   P.whiteReferenceSpectrum = white || "1,1.0,500,1.0,1000,1.0,1500,1.0,2000,1.0,2500,1.0";
   P.whiteReferenceName = white ? "Average Spiral Galaxy" : "Photon Flux";
   console.writeln( "  SPCC: " + ( dualband ? "H-alpha 656.3 / OIII 500.7" : HK.spccSzurok[0] ) + ", " + P.whiteReferenceName );
   P.autoLimitMagnitude = true;
   P.neutralizeBackground = true;
   P.backgroundUseROI = false;
   P.backgroundLow = -2.80;
   P.backgroundHigh = 2.00;
   P.generateGraphs = false;
   P.generateStarMaps = false;
   P.generateTextFiles = false;
   let done = false, reason = "", sigma = null;
   for ( let snr of HK.spccSNR )
   {
      P.psfMinSNR = snr;
      console.writeln( "  " + L( "SPCC, legkisebb csillag jel-zaj arány: %1", "SPCC, minimum star signal-to-noise ratio: %1", snr ) );
      let before = hkClone( win, "HK_spcc_elott" ), log = "";
      try
      {
         let logging = typeof console.beginLog == "function" && typeof console.endLog == "function";
         if ( logging )
            console.beginLog();
         let ok = false;
         try
         {
            ok = P.executeOn( win.mainView ) !== false;
         }
         catch ( e )
         {
            console.warningln( "** " + e );
         }
         finally
         {
            if ( logging )
               log = hkLogText( console.endLog() );
         }
         if ( !ok )
            continue;
         let fit = hkReadSPCC( log, snr, dualband );
         if ( !fit.bad )
         {
            done = true;
            sigma = fit.sigma;
            break;
         }
         reason = L( "Az SPCC eredménye nem megbízható: a katalógus csillagai nem illeszkednek a képre.", "The SPCC result is not reliable: the catalog stars do not match the image." );
         // Az illesztés hibás: az SPCC előtti kép kerül vissza.
         console.warningln( "** " + reason );
         win.mainView.beginProcess( UndoFlag.NoSwapFile );
         win.mainView.image.assign( before.mainView.image );
         win.mainView.endProcess();
      }
      finally
      {
         hkClose( before );
      }
   }
   if ( !done )
      throw new Error( reason || L( "Az SPCC nem futott le. Az ok a konzolon olvasható.", "SPCC did not complete. See the console for the reason." ) );
   hkCheckColor( win );
   return sigma;
}

function hkSimpleColor( win )
{
   let P = new ColorCalibration;
   P.structureDetection = true;
   hkExecute( P, win );
   hkCheckColor( win );
}

function hkCheckColor( win )
{
   for ( let c of hkMeasure( win.mainView.image ).channels )
      if ( !( c > 0 && c < 0.95 ) )
         throw new Error( L( "A színkalibráció egy csatornát elrontott.", "The color calibration ruined one of the channels." ) );
}

// Kétsávos szűrőre utaló név a fejlécben.
function hkIsDualband( win )
{
   return win.keywords.some( k => String( k.name ).trim().toUpperCase() == "FILTER" &&
                                  /extreme|enhance|ultimate|dual|duo|nbz|alp-?t|tri-?band|quad|ha.*o3|ha.*oiii/i.test( String( k.value ) ) );
}

// ---------------------------------------------------------------------------
// ÖSSZEHASONLÍTÓ ABLAK
// ---------------------------------------------------------------------------

// Egy kép. A nagyítás és az eltolás minden képen együtt mozog.
class HKPanel extends Frame
{
   constructor( parent, bitmap, shared )
   {
      super( parent );
      this.bitmap = bitmap;
      this.shared = shared;
      this.cache = null;
      this.cacheScale = 0;
      this.setScaledMinSize( 190, 180 );   // hat változat is kiférjen egymás mellé

      this.onPaint = () => this.paint();
      this.onResize = () => this.update();

      this.onMouseWheel = ( x, y, delta ) => {
         let levels = [ 0, 0.5, 1, 2 ];   // 0 = teljes kép
         let i = levels.indexOf( shared.zoom );
         i = Math.min( levels.length - 1, Math.max( 0, i + ( delta > 0 ? 1 : -1 ) ) );
         if ( levels[i] == shared.zoom )
            return;
         let g = this.geometry();
         let px = ( x - g.x )/g.w, py = ( y - g.y )/g.h;
         shared.zoom = levels[i];
         let s = this.scale();
         shared.cx = px - ( x - this.width/2 )/( this.bitmap.width*s );
         shared.cy = py - ( y - this.height/2 )/( this.bitmap.height*s );
         shared.refresh();
      };
      this.onMousePress = ( x, y ) => {
         this.drag = { x: x, y: y, cx: shared.cx, cy: shared.cy };
      };
      this.onMouseMove = ( x, y ) => {
         if ( !this.drag || shared.zoom == 0 )
            return;
         let s = this.scale();
         shared.cx = this.drag.cx - ( x - this.drag.x )/( this.bitmap.width*s );
         shared.cy = this.drag.cy - ( y - this.drag.y )/( this.bitmap.height*s );
         shared.refresh();
      };
      this.onMouseRelease = () => {
         this.drag = null;
      };
   }

   scale()
   {
      if ( this.shared.zoom > 0 )
         return this.shared.zoom;
      return Math.max( 0.01, Math.min( this.width/this.bitmap.width, this.height/this.bitmap.height ) );
   }

   geometry()
   {
      let s = this.scale();
      let w = this.bitmap.width*s, h = this.bitmap.height*s;
      let place = ( size, full, c ) => {
         if ( full <= size )
            return ( size - full )/2;
         return Math.min( 0, Math.max( size - full, size/2 - c*full ) );
      };
      return { s: s, w: w, h: h,
               x: Math.round( place( this.width, w, this.shared.cx ) ),
               y: Math.round( place( this.height, h, this.shared.cy ) ) };
   }

   paint()
   {
      let g = new Graphics( this );
      try
      {
         g.fillRect( 0, 0, this.width, this.height, new Brush( 0xff202020 ) );
         let q = this.geometry();
         if ( q.s >= 1 )
         {
            // Csak a látható rész kerül kirajzolásra.
            let sx0 = Math.max( 0, Math.floor( -q.x/q.s ) );
            let sy0 = Math.max( 0, Math.floor( -q.y/q.s ) );
            let sx1 = Math.min( this.bitmap.width,  Math.ceil( ( this.width - q.x )/q.s ) );
            let sy1 = Math.min( this.bitmap.height, Math.ceil( ( this.height - q.y )/q.s ) );
            if ( sx1 > sx0 && sy1 > sy0 )
               g.drawScaledBitmapRect( q.x + sx0*q.s, q.y + sy0*q.s, q.x + sx1*q.s, q.y + sy1*q.s,
                                       this.bitmap, sx0, sy0, sx1, sy1 );
         }
         else
         {
            if ( this.cache == null || this.cacheScale != q.s )
            {
               this.dropCache();
               this.cache = this.bitmap.scaledTo( Math.max( 1, Math.round( q.w ) ), Math.max( 1, Math.round( q.h ) ) );
               this.cacheScale = q.s;
            }
            g.drawBitmap( q.x, q.y, this.cache );
         }
         if ( this.overlay )
            this.overlay( g, q );
      }
      finally
      {
         g.end();
      }
   }

   dropCache()
   {
      if ( this.cache != null )
         this.cache.clear();
      this.cache = null;
   }
}

// Az ablak a képernyő bal felső sarkából indul, és akkora, hogy a képek kitöltsék a helyüket, üres keret nélkül.
// Először a lehető legnagyobb; megjelenéskor, a valódi méretek ismeretében a felesleges része lekerül.
function hkFitWindow( dialog, panels, bitmap )
{
   let screen = dialog.availableScreenRect, known = screen && screen.width > 800 && screen.height > 600, k = dialog.displayPixelRatio || 1, done = false;
   // Alul marad hely a konzolnak.
   if ( known )
      dialog.resize( Math.round( 0.99*screen.width ), Math.round( 0.86*screen.height ) );
   else
      dialog.resize( Math.round( 1280*k ), Math.round( 760*k ) );
   dialog.onShow = () => {
      if ( done )
         return;
      done = true;
      try
      {
         let n = panels.length, w = panels[0].width, h = panels[0].height, ratio = bitmap.width/bitmap.height;
         if ( w > 0 && h > 0 && ratio > 0 )
         {
            let extraW = Math.floor( n*( w - h*ratio ) ), extraH = Math.floor( h - w/ratio );
            if ( extraH > 2 )
               dialog.resize( dialog.width, dialog.height - extraH );
            else if ( extraW > 2*n )
               dialog.resize( dialog.width - extraW, dialog.height );
         }
         dialog.move( known ? screen.x0 : 0, known ? screen.y0 : 0 );
      }
      catch ( e )
      {
         console.warningln( "** " + L( "Az ablakot nem sikerült méretezni: %1", "Could not size the window: %1", e ) );
      }
   };
}

// Rövid súgó és a projekt oldala.
var HK_LINK = "https://github.com/Catpool72/MonoKidolgozo";

function hkHelp()
{
   let yes = hkAsk( L( "<p><b>%1 %2</b></p><p>Minden lépésnél több változatot látsz egymás mellett. A script megjelöli, melyiket javasolja, de te döntesz. Görgővel nagyíthatsz, húzással mozgathatod a képeket, és bármikor visszaléphetsz.</p><p>Részletes leírás, új változatok és hibajelzés:<br/>%3</p><p>Megnyissam az oldalt a böngészőben?</p>",
                       "<p><b>%1 %2</b></p><p>Each step shows several variants side by side. The script marks the one it recommends, but the choice is yours. Zoom with the mouse wheel, drag to pan, and go back at any time.</p><p>Documentation, new versions and problem reports:<br/>%3</p><p>Open the page in your browser?</p>",
                       HK_TITLE, HK_VERSION, HK_LINK ) );
   if ( !yes )
      return;
   try
   {
      Dialog.openBrowser( HK_LINK );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A böngészőt nem sikerült megnyitni. A cím: %1", "Could not open the browser. The address is: %1", HK_LINK ) );
   }
}

class HKDialog extends Dialog
{
   // info: { szam, osszes, step, bitmaps, variants, suggestion, next, canBack }
   constructor( info )
   {
      super();
      this.choice = { action: "cancel" };
      this.userResizable = true;

      // Minden felirat egy függvény, így nyelvváltáskor újra kiírható.
      this.labels = [];
      let show = f => {
         this.labels.push( f );
         f();
      };

      show( () => this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + info.szam + "/" + info.osszes + ". " + info.step.nev );

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      show( () => this.head.text = "<p><b>" +
         L( "%1/%2. lépés: %3", "Step %1 of %2: %3", info.szam, info.osszes, info.step.nev ) + "</b><br/>" +
         info.step.mit + "</p>" +
         ( hkStopReason ? "<p><b>" + L( "Miért állt meg itt?", "Why did it stop here?" ) + "</b> " + hkStopReason + "</p>" : "" ) + "<p><b>" +
         L( "Javaslatom: %1</b>, mert %2.", "Recommended: %1</b>, because %2.",
            info.variants[info.suggestion.index].nev, info.suggestion.miert ) + "</p>" );

      // Nyelvváltó a jobb felső sarokban.
      let langRow = new HorizontalSizer;
      langRow.spacing = 4;
      this.langButtons = [ "hu", "en" ].map( lang => {
         let b = new PushButton( this );
         b.text = lang.toUpperCase();
         b.toolTip = lang == "hu" ? "Magyar" : "English";
         b.setFixedWidth( 5*this.font.width( "M" ) );
         b.onClick = () => {
            hkSetLanguage( lang );
            for ( let f of this.labels )
               f();
         };
         show( () => b.enabled = hkLang != lang );
         langRow.add( b );
         return b;
      } );
      let langCol = new VerticalSizer;
      langCol.add( langRow );
      langCol.addStretch();
      let top = new HorizontalSizer;
      top.spacing = 8;
      top.add( this.head, 100 );
      top.add( langCol );

      let shared = { zoom: 0, cx: 0.5, cy: 0.5, refresh: () => {
         for ( let p of this.panels )
            p.update();
      } };
      this.panels = [];

      let row = new HorizontalSizer;
      row.spacing = 8;
      // A hosszú leírás több sorba törik, különben az az oszlop szélesebb lenne a többinél.
      let long = Math.max.apply( null, info.variants.map( v => { let t = hkInBoth( () => String( v.leiras ) ); return Math.max( t.hu.length, t.en.length ); } ) );
      let wrap = long > ( info.variants.length > 4 ? 40 : 60 );
      info.variants.forEach( ( v, i ) => {
         let best = i == info.suggestion.index;
         let panel = new HKPanel( this, info.bitmaps[i], shared );
         this.panels.push( panel );

         let label = new Label( this );
         label.useRichText = true;
         if ( wrap )
         {
            label.wordWrapping = true;
            label.setMinHeight( Math.ceil( ( 1 + Math.ceil( long/40 ) )*1.4*( this.font.pixelSize || 14 ) ) );
         }
         show( () => label.text = "<b>" + ( i + 1 ) + ". " + v.nev +
                                  ( best ? L( " - ezt javaslom", " - recommended" ) : "" ) + "</b><br/>" + v.leiras );

         let button = new PushButton( this );
         show( () => button.text = String( best ? L( "Ezt választom (javasolt)", "Choose this (recommended)" )
                                                : L( "Ezt választom", "Choose this" ) ) );
         button.defaultButton = best;
         button.onClick = () => this.finish( { action: "pick", index: i } );

         let col = new VerticalSizer;
         col.spacing = 6;
         col.add( label );
         col.add( panel, 100 );
         col.add( button );
         row.add( col, 100 );
      } );

      this.foot = new Label( this );
      this.foot.wordWrapping = true;
      show( () => this.foot.text =
         ( info.step.crop ? L( "Ez egy kivágat a képből; a kiválasztott változat a teljes képen fut le. ",
                               "This is a crop of the image; the variant you choose is applied to the full image. " ) : "" ) +
         L( "Görgővel nagyíthatsz, húzással mozgathatod a képet, mindegyik együtt mozog. ",
            "Zoom with the mouse wheel and drag to pan; all images move together. " ) +
         ( info.next ? L( "Utána ezt javaslom: %1.", "Next suggested step: %1.", info.next )
                     : L( "Ez az utolsó lépés.", "This is the last step." ) ) );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, action, enabled ) => {
         let b = new PushButton( this );
         show( () => b.text = String( text ) );
         b.enabled = enabled;
         b.onClick = () => this.finish( { action: action } );
         buttons.add( b );
      };
      add( L( "Vissza az előző lépéshez", "Back to previous step" ), "back", info.canBack );
      add( L( "Lépés kihagyása", "Skip this step" ), "skip", !info.step.stretches );
      let help = new PushButton( this );
      show( () => help.text = String( L( "Súgó", "Help" ) ) );
      help.toolTip = HK_LINK;
      help.onClick = () => hkHelp();
      buttons.add( help );
      if ( info.step.crop )
         add( L( "Másik részlet", "Another area" ), "area", true );
      if ( info.step.points )
         add( L( "Pontok módosítása", "Edit the points" ), "area", true );
      buttons.addStretch();
      add( L( "Megállás, később folytatom", "Pause, continue later" ), "pause", true );
      add( L( "Befejezés itt", "Finish here" ), "stop", true );
      add( L( "Mégsem", "Cancel" ), "cancel", true );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 10;
      this.sizer.spacing = 8;
      this.sizer.add( top );
      this.sizer.add( row, 100 );
      this.sizer.add( this.foot );
      this.sizer.add( buttons );
      this.adjustToContents();
      hkFitWindow( this, this.panels, info.bitmaps[0] );
   }

   finish( choice )
   {
      this.choice = choice;
      this.ok();
   }
}

// ---------------------------------------------------------------------------
// MEGÁLLÁS ÉS FOLYTATÁS
//
// Megálláskor a munkaképek XISF-fájlba, a többi adat egy szövegfájlba kerül.
// A felhasználó a megnyitva hagyott képeken azt csinál, amit akar; a script a következő indításkor
// a módosított képekkel folytatja.
// ---------------------------------------------------------------------------

var HK_PAUSE_KEY = "GuidedOSCProcessing/paused";

// A félbehagyott kidolgozások állapotfájljai, a legrégebbitől a legújabbig.
function hkPausedList()
{
   try
   {
      let list = JSON.parse( String( Settings.read( HK_PAUSE_KEY, DataType.String ) ) );
      return Array.isArray( list ) ? list.filter( p => File.exists( p ) ) : [];
   }
   catch ( e )
   {
      return [];
   }
}

function hkRememberPaused( list )
{
   try
   {
      Settings.write( HK_PAUSE_KEY, DataType.String, JSON.stringify( list.slice( -10 ) ) );
      return true;
   }
   catch ( e )
   {
      console.warningln( "** " + e );
      return false;
   }
}

// Ugyanaz az érték vagy függvény mindkét nyelven.
function hkInBoth( f )
{
   let saved = hkLang, both = {};
   try
   {
      for ( let lang of [ "hu", "en" ] )
      {
         hkLang = lang;
         both[lang] = f();
      }
   }
   finally
   {
      hkLang = saved;
   }
   return both;
}

function hkFreeze( text )
{
   return text instanceof HKText ? hkInBoth( () => String( text ) ) : text == null ? null : String( text );
}

function hkThaw( text )
{
   return text != null && typeof text == "object" ? L( text.hu, text.en ) : text;
}

// Minden képpontot összegez, a helyével súlyozva: ebből látszik, hozzányúltak-e a képhez.
function hkSignature( image )
{
   image = hkReader( image );
   let sum = 0;
   for ( let y = 0; y < image.height; ++y )
      for ( let x = 0; x < image.width; ++x )
         for ( let k = 0; k < image.numberOfChannels; ++k )
            sum += image.sample( x, y, k )*( x % 97 + 1 )*( y % 89 + 1 )*( k + 1 );
   return sum;
}

function hkStamp( d )
{
   let two = n => ( n < 10 ? "0" : "" ) + n;
   return { file: d.getFullYear() + two( d.getMonth() + 1 ) + two( d.getDate() ) + "_" + two( d.getHours() ) + two( d.getMinutes() ) + two( d.getSeconds() ),
            text: d.getFullYear() + "-" + two( d.getMonth() + 1 ) + "-" + two( d.getDate() ) + " " + two( d.getHours() ) + ":" + two( d.getMinutes() ) };
}

// Az SPCC-hez az eredeti kép asztrometriai megoldása is kell: a nyitott kép, vagy a fájlból megnyitott.
function hkSolvedSource( list )
{
   for ( let f of Object.values( list ).filter( f => f.megoldas ) )
   {
      let win = ImageWindow.windows.find( w => hkSamePath( w.filePath, f.filePath ) );
      if ( !win && f.filePath && File.exists( f.filePath ) )
      {
         win = ImageWindow.open( f.filePath )[0];
         if ( win && !win.isNull )
            hkWindows.push( win );   // a végén bezárjuk
      }
      if ( win && !win.isNull && win.hasAstrometricSolution )
         return win;
   }
   return null;
}

// Mit kell elmenteni, és hogyan áll belőle vissza az állapot?
function hkSourceMap( src )
{
   return { kep: src };
}

function hkFolderSource( src )
{
   return src;
}

function hkStateWindows( state )
{
   return { kep: state.win, csillagok: state.stars, csillagtalan: state.starless };
}

function hkStateData( state )
{
   return { stretch: state.stretch, late: !!state.late, dust: !!state.dust, dualband: !!state.dualband, starK: state.starK || 0, starsBack: !!state.starsBack, celpont: hkTarget, pontok: hkPoints };
}

function hkStateFrom( w, data )
{
   hkTarget = data.celpont || "auto";
   hkPoints = data.pontok || null;
   return Object.assign( { win: w.kep, stars: w.csillagok || null, starless: w.csillagtalan || null, starsBack: false }, data );
}

function hkSourceFrom( sources, solved )
{
   hkOriginal = hkSolvedSource( solved ) || sources.kep;
   return sources.kep;
}

function hkMainKey()
{
   return "kep";
}

// A megnyitott munkakép nevének vége.
function hkRole( key )
{
   return key == "kep" ? "" : key == "csillagtalan" ? L( "_csillagtalan", "_starless" ) : L( "_csillagok", "_stars" );
}

// A megállások fájljai ebbe az almappába kerülnek, a végén a script felajánlja a törlésüket.
var HK_PAUSE_DIR = "pause_temp";
var hkTemps = [];   // ennek a kidolgozásnak az eddigi megállásai (állapotfájlok)

function hkPauseSubfolder( dir )
{
   let sub = dir + ( /[\/\\]$/.test( dir ) ? "" : "/" ) + HK_PAUSE_DIR;
   try
   {
      if ( !File.directoryExists( sub ) )
         File.createDirectory( sub, true );
      if ( File.directoryExists( sub ) )
         return sub;
   }
   catch ( e )
   {
      console.warningln( "** " + e );
   }
   console.warningln( "** " + L( "Az almappát nem sikerült létrehozni, a fájlok a kép mellé kerülnek: %1", "The subfolder could not be created, so the files go next to the image: %1", sub ) );
   return dir;
}

// A kész kidolgozás után: törölje-e a megállásokhoz mentett fájlokat?
function hkCleanPause()
{
   let files = [], add = p => {
      if ( p && files.indexOf( p ) < 0 && File.exists( p ) )
         files.push( p );
   };
   for ( let path of hkTemps )
      try
      {
         if ( File.exists( path ) )
            for ( let f of hkLoadPaused( path ).fajlok )
               add( f.fajl );
         add( path );
      }
      catch ( e )
      {
         console.warningln( "** " + path + ": " + e );
      }
   if ( files.length == 0 ||
        !hkAsk( L( "<p>A megállásokhoz %1 ideiglenes fájl készült. Töröljem őket?</p><p>A megnyitott félbehagyott képek ablaka is bezárul. A kész kép, a választásaid listája és az eredeti kép megmarad.</p>",
                   "<p>%1 temporary files were saved when you paused. Delete them?</p><p>The windows of the paused images will be closed too. The finished image, the list of your choices and the original image are kept.</p>", files.length ) ) )
      return;
   let failed = [];
   for ( let win of ImageWindow.windows.slice() )
      if ( files.some( f => hkSamePath( win.filePath, f ) ) )
         win.forceClose();
   for ( let f of files )
      try
      {
         File.remove( f );
      }
      catch ( e )
      {
         failed.push( f );
      }
   // Az almappa csak akkor törlődik, ha üres maradt.
   for ( let dir of files.map( f => File.extractDrive( f ) + File.extractDirectory( f ) ).filter( ( d, i, a ) => a.indexOf( d ) == i && d.replace( /^.*[\/\\](?=.)/, "" ).replace( /[\/\\]$/, "" ) == HK_PAUSE_DIR ) )
      try
      {
         File.removeDirectory( dir );
      }
      catch ( e )
      {
         // más kidolgozás fájljai is vannak benne
      }
   if ( failed.length )
      console.warningln( "** " + L( "Ezeket nem sikerült törölni: %1", "These could not be deleted: %1", failed.join( ", " ) ) );
   else
      console.noteln( "<end><cbr>* " + L( "Az ideiglenes fájlok törölve.", "The temporary files have been deleted." ) );
}

// Az eredeti kép mappája, vagy amit a felhasználó választ; null, ha egyik sincs.
function hkPauseFolder( src )
{
   if ( src.filePath )
      return File.extractDrive( src.filePath ) + File.extractDirectory( src.filePath );
   let d = new GetDirectoryDialog;
   d.caption = String( L( "Hová mentsem a félbehagyott kidolgozást?", "Where should the paused processing be saved?" ) );
   return d.execute() ? d.directory : null;
}

function hkSaveWindow( win, path )
{
   if ( win.saveAs( path, false, false, false, false ) === false )
      throw new Error( L( "A képet nem sikerült elmenteni: %1", "The image could not be saved: %1", path ) );
}

// Elmenti az állapotot az i. lépés előtt. Hamis, ha a felhasználó nem választott mappát.
function hkPause( state, i, src, baseId )
{
   let sources = hkSourceMap( src ), dir = hkPauseFolder( hkFolderSource( src ) );
   if ( !dir )
      return false;
   dir = hkPauseSubfolder( dir );
   let now = hkStamp( new Date ), base = dir + ( /[\/\\]$/.test( dir ) ? "" : "/" ) + baseId + "_folytatas_" + now.file, path = base + ".json";
   console.noteln( "<end><cbr>* " + L( "A félbehagyott kidolgozás mentése...", "Saving the paused processing..." ) );
   console.flush();
   CoreApplication.processEvents();

   // Ugyanaz a kép több szerepben is előfordulhat, elég egyszer elmenteni.
   let windows = hkStateWindows( state ), saved = [], kepek = {};
   for ( let k of Object.keys( windows ).filter( k => windows[k] ) )
   {
      let n = saved.findIndex( e => e.win === windows[k] );
      if ( n < 0 )
      {
         let img = windows[k].mainView.image, file = base + "_" + k + ".xisf";
         let info = { fajl: file, szelesseg: img.width, magassag: img.height, csatornak: img.numberOfChannels, median: hkMeasure( img ).med, ujjlenyomat: hkSignature( img ) };
         hkSaveWindow( windows[k], file );
         n = saved.push( { win: windows[k], key: k, info: info } ) - 1;
      }
      kepek[k] = n;
   }
   let forras = {};
   for ( let k in sources )
      if ( sources[k] )
         forras[k] = { id: sources[k].mainView.id, filePath: sources[k].filePath ? String( sources[k].filePath ) : "", megoldas: !!sources[k].hasAstrometricSolution };
   let data = {
      program: HK_TITLE, verzio: HK_VERSION, mikor: now.text,
      lepes: hkSteps[i].nev.hu, lepesNev: hkFreeze( hkSteps[i].nev ), szam: i + 1,
      baseId: baseId, forras: forras, kepek: kepek, fajlok: saved.map( e => e.info ),
      recept: hkRecipe, elozmeny: hkTemps,
      linear: !!state.linear, adatok: hkStateData( state ), szurok: HK.szurok || null, rgbKalibral: !!HK.rgbKalibral,
      log: state.log.map( hkFreeze ),
      rec: state.rec.map( e => ( { nev: hkFreeze( e.nev ), v: hkFreeze( e.v ), leiras: hkFreeze( e.leiras ), javaslat: hkFreeze( e.javaslat ),
                                   jegyzet: hkFreeze( e.jegyzet ), kezi: !!e.kezi, sorszam: e.sorszam || 0, meres: e.meres ? hkInBoth( e.meres ) : null } ) )
   };
   // Csak ASCII-karakterek, így a fájl kódolása nem számít.
   let text = JSON.stringify( data, null, 1 ).replace( /[^\x00-\x7e]/g, c => "\\u" + ( "000" + c.charCodeAt( 0 ).toString( 16 ) ).slice( -4 ) );
   hkWriteText( path, text.split( "\n" ) );
   if ( JSON.stringify( hkLoadPaused( path ) ) !== JSON.stringify( data ) )
      throw new Error( L( "Az állapotfájlt nem sikerült visszaolvasni: %1", "The state file could not be read back: %1", path ) );
   if ( !hkRememberPaused( hkPausedList().concat( [ path ] ) ) )
      throw new Error( L( "Nem sikerült megjegyezni a félbehagyott kidolgozást.", "The paused processing could not be registered." ) );

   for ( let e of saved )
      hkShow( e.win, baseId + L( "_felbehagyott", "_paused" ) + hkRole( e.key ) );
   let main = windows[hkMainKey( windows )];
   main.bringToFront();
   console.noteln( "<end><cbr>* " + L( "Elmentve: %1", "Saved: %1", path ) );
   let others = saved.filter( e => e.win !== main ).map( e => e.win.mainView.id );
   ( new MessageBox( "<p>" + L( "A kidolgozás a(z) %1. lépésnél áll: <b>%2</b>.", "Processing is paused at step %1: <b>%2</b>.", i + 1, hkSteps[i].nev ) + "</p><p>" +
                     L( "Most dolgozhatsz ezen a képen: <b>%1</b>.", "You can now work on this image: <b>%1</b>.", main.mainView.id ) + " " +
                     ( others.length ? L( "A többi munkaképet is módosíthatod: %1.", "You can also modify the other working images: %1.", others.join( ", " ) ) + " " : "" ) +
                     L( "Ha kész vagy, indítsd el újra a scriptet, és a módosított képekkel folytatja.", "When you are done, start the script again and it will continue with the modified images." ) + "</p><p>" +
                     L( "Ne vágd, ne forgasd és ne méretezd át őket.", "Do not crop, rotate or resize them." ) + " " +
                     ( state.linear ? L( "A képek még lineárisak: ne nyújtsd meg, csak az STF-et használd a megnézésükhöz.", "The images are still linear: do not stretch them, use only the STF to view them." ) + " " : "" ) +
                     L( "Ha közben bezárod a módosított képet vagy a PixInsightot, előbb mentsd el (Ctrl+S).", "If you close the modified image or PixInsight in the meantime, save it first (Ctrl+S)." ) + "</p>",
                     HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
   return true;
}

function hkLoadPaused( path )
{
   return JSON.parse( String( File.readTextFile( path ) ) );
}

function hkSamePath( a, b )
{
   let norm = p => String( p || "" ).replace( /\\/g, "/" ).toLowerCase();
   return norm( a ) != "" && norm( a ) == norm( b );
}

// Munkapéldány a félbehagyott képről. Ha a kép meg van nyitva, a nyitott, akár el sem mentett változat számít.
function hkPausedWindow( data, id )
{
   let path = data.fajl, win = ImageWindow.windows.find( w => hkSamePath( w.filePath, path ) ), opened = false;
   if ( !win )
   {
      if ( !File.exists( path ) )
         throw new Error( L( "Nem találom ezt a képet: %1", "Cannot find this image: %1", path ) );
      win = ImageWindow.open( path )[0];
      opened = true;
      if ( !win || win.isNull )
         throw new Error( L( "Nem sikerült megnyitni ezt a képet: %1", "Could not open this image: %1", path ) );
   }
   try
   {
      let img = win.mainView.image;
      if ( img.width != data.szelesseg || img.height != data.magassag )
         throw new Error( L( "Megváltozott a kép mérete (%1), ezért a többi munkakép már nem illik rá. Vond vissza a vágást vagy az átméretezést, és indítsd újra a scriptet.",
                             "The size of the image has changed (%1), so the other working images no longer fit it. Undo the crop or resize and start the script again.", win.mainView.id ) );
      if ( img.numberOfChannels != data.csatornak )
         throw new Error( L( "Megváltozott a csatornák száma (mono vagy színes): %1", "The number of channels has changed (mono or color): %1", win.mainView.id ) );
      return hkClone( win, id );
   }
   finally
   {
      if ( opened )
         win.forceClose();
   }
}

// Mit csinált kézzel a felhasználó? Rövid szöveg a választások listájába; üres, ha nem ír semmit.
class HKNoteDialog extends Dialog
{
   constructor()
   {
      super();
      this.windowTitle = HK_TITLE + " " + HK_VERSION;
      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.setScaledMinWidth( 560 );
      this.head.text = String( L( "<p><b>Mit módosítottál kézzel a képen?</b><br/>Bekerül a választásaid listájába, így később is tudni fogod. Például: GradientCorrection, 2-es fok, CloneStamp. Üresen is hagyhatod.</p>",
                                  "<p><b>What did you change in the image by hand?</b><br/>It goes into the list of your choices, so you will know it later. For example: GradientCorrection, degree 2, CloneStamp. You can leave it empty.</p>" ) );
      this.edit = new Edit( this );
      this.okButton = new PushButton( this );
      this.okButton.text = String( L( "Folytatás", "Continue" ) );
      this.okButton.defaultButton = true;
      this.okButton.onClick = () => this.ok();
      let buttons = new HorizontalSizer;
      buttons.addStretch();
      buttons.add( this.okButton );
      this.sizer = new VerticalSizer;
      this.sizer.margin = 8;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );
      this.sizer.add( this.edit );
      this.sizer.add( buttons );
      this.adjustToContents();
   }
}

function hkAskNote()
{
   try
   {
      let dialog = new HKNoteDialog;
      return dialog.execute() ? String( dialog.edit.text ).replace( /[<>]/g, "" ).replace( /%(?=\d)/g, "% " ).replace( /\s+/g, " " ).trim() : "";
   }
   catch ( e )
   {
      console.warningln( "** " + e );   // megjegyzés nélkül is folytatható
      return "";
   }
}

// Megkérdezi, folytassa-e a félbehagyott kidolgozást.
// null: új kidolgozás; false: kilépés; különben { path, i, baseId, src, state }.
function hkResume()
{
   let list = [];
   for ( let path of hkPausedList() )
      try
      {
         list.push( { path: path, data: hkLoadPaused( path ) } );
      }
      catch ( e )
      {
         console.warningln( "** " + path + ": " + e );
      }
   if ( list.length == 0 )
      return null;
   // Az aktív képhez tartozó, vagy ha nincs ilyen, a legutóbbi.
   let active = ImageWindow.activeWindow, hit = null;
   if ( active && !active.isNull )
      for ( let p of list )
         if ( p.data.fajlok.some( f => hkSamePath( active.filePath, f.fajl ) ) || Object.values( p.data.forras ).some( f => hkSamePath( active.filePath, f.filePath ) ) )
            hit = p;
   let found = hit || list[list.length - 1], data = found.data;
   let answer = ( new MessageBox( hkBoth( L( "<p>Van egy félbehagyott kidolgozás: <b>%1</b>, %2. lépés: %3 (%4). Folytatod?</p><p>Igen: folytatás a módosított képekkel.<br/>Nem: új kidolgozás, a félbehagyott megmarad.</p>",
                                             "<p>There is a paused processing: <b>%1</b>, step %2: %3 (%4). Continue it?</p><p>Yes: continue with the modified images.<br/>No: start a new one; the paused one is kept.</p>",
                                             data.baseId, data.szam, hkThaw( data.lepesNev ), data.mikor ) ),
                                  HK_TITLE, StdIcon.Question, StdButton.Yes, StdButton.No, StdButton.Cancel ) ).execute();
   if ( answer == StdButton.No )
      return null;
   if ( answer != StdButton.Yes )
      return false;

   let i = hkSteps.findIndex( s => s.nev.hu == data.lepes );
   if ( i < 0 )
      throw new Error( L( "Ebben a verzióban nincs ilyen lépés: %1", "This version has no such step: %1", hkThaw( data.lepesNev ) ) );
   let windows = data.fajlok.map( ( f, n ) => hkPausedWindow( f, "HK_folytatas" + n ) ), changed = [], stretched = false;
   windows.forEach( ( win, n ) => {
      let f = data.fajlok[n], key = Object.keys( data.kepek ).find( k => data.kepek[k] == n );
      if ( hkSignature( win.mainView.image ) !== f.ujjlenyomat )
      {
         changed.push( ( hkRole( key ) || L( "_kep", "_image" ) ).toString().slice( 1 ) );
         stretched = stretched || data.linear && f.median < 0.10 && hkMeasure( win.mainView.image ).med > 0.10;
      }
   } );
   if ( stretched &&
        !hkAsk( L( "A félbehagyott kép még lineáris volt, most viszont nyújtottnak látszik. A script később maga is megnyújtja. Folytassam így is?",
                   "The paused image was still linear, but it now looks stretched. The script will stretch it later itself. Continue anyway?" ) ) )
      return false;
   let own = changed.length ? hkAskNote() : "";
   let note = changed.length ? L( "Itt megálltál, és kézzel módosítottál (%1). Ezt a részt a lista nem tudja megismételni.", "You paused here and modified images by hand (%1). This list cannot repeat that part.", changed.join( ", " ) )
                             : L( "Itt megálltál, a képeket nem módosítottad.", "You paused here and did not modify the images." );
   if ( own )
      note = L( "%1 Megjegyzésed: %2", "%1 Your note: %2", note, own );
   console.noteln( "<end><cbr>* " + L( "Folytatás a(z) %1. lépéstől. %2", "Continuing from step %1. %2", i + 1, note ) );
   let w = {}, sources = {}, lines = m => () => m[hkLang];
   for ( let k in data.kepek )
      w[k] = windows[data.kepek[k]];
   for ( let k in data.forras )
      sources[k] = { mainView: { id: data.forras[k].id }, filePath: data.forras[k].filePath, hasAstrometricSolution: false, keywords: [] };
   HK.szurok = data.szurok;
   HK.rgbKalibral = data.rgbKalibral;
   let state = hkStateFrom( w, data.adatok );
   state.linear = data.linear;
   if ( state.starsBack && hkSignature( w.kep.mainView.image ) !== data.fajlok[data.kepek.kep].ujjlenyomat )
      state.starK = 0;   // a csillagok újbóli visszatétele eldobná a kézi módosítást
   state.log = data.log.map( hkThaw ).concat( [ note ] );
   state.rec = data.rec.map( e => ( { nev: hkThaw( e.nev ), v: hkThaw( e.v ), leiras: hkThaw( e.leiras ), javaslat: hkThaw( e.javaslat ),
                                      jegyzet: hkThaw( e.jegyzet ), kezi: e.kezi, sorszam: e.sorszam, meres: e.meres ? lines( e.meres ) : null } ) ).concat( [ { jegyzet: note, kezi: changed.length > 0 } ] );
   hkRecipe = data.recept || null;
   hkTemps = ( data.elozmeny || [] ).concat( [ found.path ] );
   return { path: found.path, i: i, baseId: data.baseId, src: hkSourceFrom( sources, i == 0 ? data.forras : {} ), state: state };
}

// A félbehagyott kidolgozás, ha a felhasználó folytatni akarja; null: új kidolgozás; false: kilépés.
function hkTryResume()
{
   let back = false;
   try
   {
      back = hkResume();
   }
   catch ( e )
   {
      hkError( L( "<p>A félbehagyott kidolgozást nem sikerült folytatni:</p><p>%1</p>", "<p>The paused processing could not be continued:</p><p>%1</p>", e ) );
   }
   if ( back === false )
      for ( let w of hkWindows.slice() )
         hkClose( w );
   return back;
}

// Megállás a főciklusból. Igaz, ha sikerült, és a script kiléphet.
function hkTryPause( state, i, src, baseId, back )
{
   try
   {
      if ( !hkPause( state, i, src, baseId ) )
         return false;
      hkForget( back );   // a korábbi megállás helyére ez lép
      return true;
   }
   catch ( e )
   {
      console.criticalln( "<end><cbr>*** " + e );
      hkError( L( "<p>Nem sikerült elmenteni a félbehagyott kidolgozást:</p><p>%1</p><p>A script ugyanennél a lépésnél folytatja.</p>",
                  "<p>The paused processing could not be saved:</p><p>%1</p><p>The script continues with the same step.</p>", e ) );
      return false;
   }
}

function hkForget( back )
{
   if ( back )
      hkRememberPaused( hkPausedList().filter( p => p != back.path ) );
}

// ---------------------------------------------------------------------------
// BETÖLTÖTT VÁLASZTÁSOK: egy korábbi txt alapján a script magától végigmegy a lépéseken
// ---------------------------------------------------------------------------

// Az éppen futó lista: { fajl, elemek: [ { lepes, szam, eredeti, nev } | { lepes, jegyzet } ], meddig }, vagy null.
// lepes és meddig: a lépés magyar neve; szam: a választás sorszáma, 0 = kihagyás; meddig: ettől a lépéstől kérdez.
var hkRecipe = null;

function hkStepIndex( nev )
{
   return hkSteps.findIndex( s => s.nev.hu == nev );
}

// Melyik lépés nevével kezdődik a szöveg ("lépés: változat")? { lepes, nev }, vagy null.
function hkSplitChoice( text )
{
   let best = null;
   for ( let s of hkSteps )
      for ( let n of [ s.nev.hu, s.nev.en ] )
         if ( text.indexOf( n + ":" ) == 0 && ( !best || n.length > best.n ) )
            best = { lepes: s.nev.hu, nev: text.substr( n.length + 1 ).trim(), n: n.length };
   return best;
}

// Ha a fájl UTF-8 bájtjai külön betűként jönnek vissza, összerakja őket.
function hkDecode( text )
{
   try
   {
      return decodeURIComponent( escape( text ) );
   }
   catch ( e )
   {
      return text;   // már jó
   }
}

// A választások listája a txt soraiból. A régi, számpárok nélküli listát is érti, ott a nevek döntenek.
function hkParseRecipe( text )
{
   let lines = hkDecode( String( text ) ).replace( /^\ufeff/, "" ).split( /\r\n|\r|\n/ ), pair = /^\s*(\d+)\s*=\s*(\d+|-)(?:\s+(.*?))?\s*$/;
   let pairs = lines.some( l => pair.test( l ) ), items = [], note = null, start = !pairs;
   let add = item => {
      if ( note != null )
         items.push( { lepes: item.lepes, jegyzet: note } );
      note = null;
      items.push( item );
   };
   for ( let l of lines )
   {
      let m = pair.exec( l );
      start = start || m != null || /^(Újrafuttatás|Rerun)/.test( l );
      if ( !start )
         continue;
      let n = /^\s*--\s+(.*)$/.exec( l );
      if ( n )
      {
         if ( pairs || /kézzel módosított|by hand/.test( n[1] ) )
            note = n[1];
         continue;
      }
      if ( pairs )
      {
         if ( !m )
            continue;
         let rest = m[3] || "", from = /\s*\[(\d+)\]$/.exec( rest );
         let c = hkSplitChoice( rest.replace( /\s*\[\d+\]$/, "" ) );
         // Név nélkül csak a lépés száma marad.
         let s = c ? c.lepes : hkSteps[m[1] - 1] ? hkSteps[m[1] - 1].nev.hu : null;
         if ( s != null )
            add( { lepes: s, szam: m[2] == "-" ? null : parseInt( m[2] ), eredeti: from ? parseInt( from[1] ) : null, nev: c ? c.nev : "" } );
         continue;
      }
      m = /^ ?[ *] {1,2}\d+\.\s+(.*)$/.exec( l );
      let c = m ? hkSplitChoice( m[1].replace( /\s+\[(javaslat|recommended): .*\]$/, "" ) ) : null;
      if ( c )
         add( { lepes: c.lepes, szam: /^(kihagyva|skipped)$/.test( c.nev ) ? 0 : null, eredeti: null, nev: c.nev } );
   }
   return items;
}

// Miért áll meg a betöltött lista ennél a lépésnél? A lépés ablaka kiírja; null, ha nem a lista miatt állt meg.
var hkStopReason = null;

function hkStopped( reason )
{
   hkStopReason = reason;
   return null;
}

function hkEscape( text )
{
   return String( text ).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" );
}

// "Guided Mono Processing" -> "Mono"; ez kerül a lista fájlnevébe.
function hkShortTitle( title )
{
   return title.replace( /^Guided /, "" ).replace( / Processing$/, "" ).replace( / /g, "" );
}

// Melyik másik scripttel készült a lista? Az első sorában áll. null: ezzel készült, vagy nem derül ki.
function hkForeignList( text )
{
   let m = /^\ufeff?\s*(Guided [A-Za-z ]+?) \d+\.\d+/.exec( hkDecode( String( text ) ) );
   return m && m[1] != HK_TITLE ? m[1] : null;
}

// Melyik változat felel meg a betöltött sornak? -1: egyik sem.
// Ha a számot nem írták át, a név dönt, mert a változatok sorszáma verziónként eltérhet.
function hkRecipeVariant( item, variants )
{
   if ( item.szam == null || item.szam === item.eredeti )
   {
      let byName = variants.findIndex( v => {
         let n = hkInBoth( () => String( v.nev ) );
         return n.hu == item.nev || n.en == item.nev;
      } );
      if ( byName >= 0 || item.nev != "" )
         return byName;
   }
   return item.szam >= 1 && item.szam <= variants.length ? item.szam - 1 : -1;
}

// A célpont típusa egy választáslistából; régebbi listában nincs ilyen sor.
function hkParseTarget( text )
{
   let m = /^ *(?:Célpont|Target): (.+?)\s*$/m.exec( hkDecode( String( text ) ) );
   let t = m ? HK_TARGETS.find( q => {
      let n = hkInBoth( () => String( q.nev ) );
      return n.hu == m[1] || n.en == m[1];
   } ) : null;
   return t ? t.id : null;
}

// A háttérpontok egy választáslistából: x/y a kép arányában, a * az ellenőrző pont jele.
function hkParsePoints( text )
{
   let m = /^ *(?:Háttérpontok|Background points): (.+?)\s*$/m.exec( hkDecode( String( text ) ) );
   if ( !m )
      return null;
   let out = { pont: [], proba: [] };
   for ( let t of m[1].split( /\s+/ ) )
   {
      let q = /^([01]\.\d+)\/([01]\.\d+)(\*?)$/.exec( t );
      if ( q && q[1] <= 1 && q[2] <= 1 )
         ( q[3] ? out.proba : out.pont ).push( { x: +q[1], y: +q[2] } );
   }
   return out.pont.length ? out : null;
}

// A számpárok, amelyekkel a feldolgozás később megismételhető.
function hkRecipeLines( state )
{
   let t = [ "", L( "Újrafuttatáshoz (lépés = választás). Ezt a fájlt a script induláskor be tudja tölteni. A második számot átírhatod; 0 = a lépés kihagyása.",
                    "Rerun data (step = choice). The script can load this file when it starts. You can change the second number; 0 = skip the step." ) ], points = null;
   for ( let e of state.rec )
      if ( e.jegyzet )
      {
         if ( e.kezi )
            t.push( "  -- " + e.jegyzet );
      }
      else
      {
         let i = hkSteps.findIndex( s => s.nev.hu == e.nev.hu ) + 1, n = ( i < 10 ? " " : "" ) + i;
         if ( hkPoints && hkPoints.pont.length && e.nev.hu == "Háttér kiegyenlítése" )
            points = L( "Háttérpontok: %1", "Background points: %1", hkPoints.pont.map( p => p.x.toFixed( 4 ) + "/" + p.y.toFixed( 4 ) ).concat( hkPoints.proba.map( p => p.x.toFixed( 4 ) + "/" + p.y.toFixed( 4 ) + "*" ) ).join( " " ) );
         t.push( "  " + n + " = " + ( e.v == null ? "0" : e.sorszam ? e.sorszam : "-" ) + "   " + e.nev + ": " + ( e.v == null ? L( "kihagyva", "skipped" ) : e.v ) + ( e.sorszam ? "  [" + e.sorszam + "]" : "" ) );
      }
   t.push( "", L( "Célpont: %1", "Target: %1", hkTargetName( hkTarget ) ) );
   if ( points )
      t.push( points );
   return t;
}

// A lista SPCC-t kér? A számot átírva a 2. és a 3. változat az SPCC (ha a képnek van asztrometriai megoldása).
function hkRecipeNeedsSPCC( recipe )
{
   let item = recipe.elemek.find( e => e.lepes == hkSteps[0].nev.hu && e.jegyzet === undefined );
   if ( !item )
      return false;
   return item.szam == null || item.szam === item.eredeti ? /^SPCC/.test( item.nev ) : item.szam == 2 || item.szam == 3;
}

// Az induló ablak: új kidolgozás, vagy egy korábbi txt választásainak a betöltése.
class HKStartDialog extends Dialog
{
   constructor( src )
   {
      super();
      this.recipe = null;
      this.source = src;
      this.windowTitle = HK_TITLE + " " + HK_VERSION;
      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.setScaledMinWidth( 620 );
      this.info = new Label( this );
      this.info.useRichText = true;
      this.info.wordWrapping = true;
      this.info.setScaledMinWidth( 620 );
      this.untilLabel = new Label( this );
      this.until = new ComboBox( this );
      this.targetLabel = new Label( this );
      this.target = new ComboBox( this );
      this.langButtons = [ "hu", "en" ].map( lang => {
         let b = new PushButton( this );
         b.text = lang.toUpperCase();
         b.onClick = () => {
            hkSetLanguage( lang );
            this.refresh();
         };
         return b;
      } );
      this.loadButton = new PushButton( this );
      this.loadButton.onClick = () => {
         let d = new OpenFileDialog;
         d.caption = String( L( "Melyik választáslistát töltsem be?", "Which list of choices should be loaded?" ) );
         d.filters = [ [ String( L( "Szövegfájl", "Text file" ) ), "*.txt" ] ];
         if ( src.filePath )
            d.initialPath = File.extractDrive( src.filePath ) + File.extractDirectory( src.filePath );
         if ( d.execute() )
            this.load( String( d.filePath || d.fileName ) );
      };
      this.startButton = new PushButton( this );
      this.startButton.defaultButton = true;
      this.startButton.onClick = () => this.ok();
      this.cancelButton = new PushButton( this );
      this.cancelButton.onClick = () => this.cancel();

      let top = new HorizontalSizer, middle = new HorizontalSizer, bottom = new HorizontalSizer;
      top.spacing = middle.spacing = bottom.spacing = 8;
      top.addStretch();
      for ( let b of this.langButtons )
         top.add( b );
      let kind = new HorizontalSizer;
      kind.spacing = 8;
      kind.add( this.targetLabel );
      kind.add( this.target, 100 );
      middle.add( this.untilLabel );
      middle.add( this.until, 100 );
      bottom.add( this.loadButton );
      bottom.addStretch();
      bottom.add( this.startButton );
      bottom.add( this.cancelButton );
      this.sizer = new VerticalSizer;
      this.sizer.margin = 12;
      this.sizer.spacing = 10;
      this.sizer.add( top );
      this.sizer.add( kind );
      this.sizer.add( this.head );
      this.sizer.add( this.info );
      this.sizer.add( middle );
      this.sizer.add( bottom );
      this.refresh();
      this.adjustToContents();
   }

   load( path )
   {
      try
      {
         let text = File.readTextFile( path ), items = hkParseRecipe( text ), other = hkForeignList( text );
         if ( !items.some( e => e.jegyzet === undefined ) )
            throw new Error( L( "Ebben a fájlban nem találok választásokat.", "No choices were found in this file." ) );
         if ( !other || hkAsk( L( "<p>Ez a lista nem ezzel a scripttel készült, hanem ezzel: <b>%1</b>.</p><p>Itt csak az azonos nevű lépések futnak le magától, a többinél a script megáll, és te döntesz.</p><p>Betöltsem mégis?</p>",
                                  "<p>This list was made with another script: <b>%1</b>.</p><p>Only the steps with the same name will run by themselves here; at the others the script stops and you decide.</p><p>Load it anyway?</p>", other ) ) )
         {
            this.recipe = { fajl: path, elemek: items, meddig: null, mas: other, pontok: hkParsePoints( text ) };
            // Régebbi listában nincs célpont, olyankor az marad, amit a felhasználó beállított.
            let kind = HK_TARGETS.findIndex( t => t.id == hkParseTarget( text ) );
            if ( kind >= 0 )
               this.target.currentItem = kind;
         }
      }
      catch ( e )
      {
         hkError( L( "<p>A választások listáját nem sikerült betölteni:</p><p>%1</p>", "<p>The list of choices could not be loaded:</p><p>%1</p>", e ) );
      }
      this.refresh();
      this.adjustToContents();
   }

   refresh()
   {
      let r = this.recipe;
      this.langButtons[0].enabled = hkLang != "hu";
      this.langButtons[1].enabled = hkLang != "en";
      this.head.text = String( L( "<p><b>Új kidolgozás</b><br/>Végigmehetsz a lépéseken magad, vagy betöltheted egy korábbi kidolgozás választásainak a txt-fájlját, és a script azokat magától lefuttatja.</p>",
                                  "<p><b>New processing</b><br/>You can go through the steps yourself, or load the txt file with the choices of an earlier processing, and the script runs them by itself.</p>" ) );
      let info = r ? L( "Betöltve: %1 (%2 választás)", "Loaded: %1 (%2 choices)", r.fajl.replace( /^.*[\/\\]/, "" ).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" ), r.elemek.filter( e => e.jegyzet === undefined ).length )
                   : L( "Nincs betöltött lista.", "No list is loaded." );
      let warning = r && !this.source.hasAstrometricSolution && hkRecipeNeedsSPCC( r )
                    ? L( "<p><b>Figyelem:</b> a lista SPCC színkalibrációt kér, de ennek a képnek nincs asztrometriai megoldása. Így a script az 1. lépésnél megáll, és te döntesz. Ha ugyanazt az eredményt szeretnéd, lépj ki, futtasd le a képen az ImageSolver scriptet, mentsd el a képet, és indítsd újra.</p>",
                         "<p><b>Warning:</b> the list asks for SPCC color calibration, but this image has no astrometric solution. The script will stop at step 1 and you decide there. For the same result, cancel, run the ImageSolver script on the image, save the image and start again.</p>" ) : "";
      let foreign = r && r.mas ? L( "<p><b>Figyelem:</b> ez a lista a %1 scripttel készült.</p>", "<p><b>Warning:</b> this list was made with %1.</p>", r.mas ) : "";
      this.info.text = foreign + "<p>" + info + "</p>" + warning;
      this.untilLabel.text = String( L( "Meddig menjen magától?", "How far should it run by itself?" ) );
      hkSteps.forEach( ( s, i ) => {
         let text = String( i == 0 ? L( "A végéig", "To the end" ) : L( "Álljon meg itt: %1. %2", "Stop at: %1. %2", i + 1, s.nev ) );
         if ( this.filled )
            this.until.setItemText( i, text );
         else
            this.until.addItem( text );
      } );
      HK_TARGETS.forEach( ( t, i ) => {
         if ( this.filled )
            this.target.setItemText( i, String( t.nev ) );
         else
            this.target.addItem( String( t.nev ) );
      } );
      this.targetLabel.text = String( L( "Mi van a képen?", "What is in the image?" ) );
      this.target.toolTip = String( L( "Ettől függ, mit tekint a script háttérnek, és melyik változatot ajánlja. A képhez ez nem nyúl.", "This tells the script what to treat as background and which variants to recommend. It does not change the image." ) );
      this.filled = true;
      this.until.enabled = r != null;
      this.loadButton.text = String( L( "Választások betöltése...", "Load choices..." ) );
      this.startButton.text = String( L( "Indítás", "Start" ) );
      this.cancelButton.text = String( L( "Mégsem", "Cancel" ) );
   }

   // Nem lehet "result" a neve: az a PixInsight ablakainak saját tulajdonsága.
   chosenRecipe()
   {
      if ( this.recipe && this.until.currentItem > 0 )
         this.recipe.meddig = hkSteps[this.until.currentItem].nev.hu;
      return this.recipe;
   }
}

// Hamis, ha a felhasználó nem akarja elkezdeni.
function hkStart( src )
{
   let dialog = new HKStartDialog( src );
   if ( !dialog.execute() )
      return false;
   hkRecipe = dialog.chosenRecipe();
   hkTarget = HK_TARGETS[Math.max( 0, dialog.target.currentItem )].id;
   return true;
}

// Az i. lépés a betöltött lista alapján. null: ezt a lépést a felhasználó dönti el; "pause": meg kell állni;
// különben ugyanaz, mint a hkRunStep eredménye.
function hkReplay( i, state )
{
   hkStopReason = null;
   if ( !hkRecipe )
      return null;
   let step = hkSteps[i], until = hkRecipe.meddig == null ? -1 : hkStepIndex( hkRecipe.meddig );
   if ( until >= 0 && i >= until )
   {
      console.noteln( "<end><cbr>* " + L( "A betöltött választások idáig tartottak, innen te döntesz.", "The loaded choices were set to run up to this point; from here you decide." ) );
      hkRecipe = null;
      return hkStopped( L( "Az indításkor azt kérted, hogy a betöltött lista eddig a lépésig fusson. Innen te döntesz.", "At the start you asked for the loaded list to run up to this step. From here you decide." ) );
   }

   // Itt kézi módosítás volt, azt nem lehet megismételni.
   let n = hkRecipe.elemek.findIndex( e => e.lepes == step.nev.hu && e.jegyzet !== undefined );
   if ( n >= 0 )
   {
      let note = hkRecipe.elemek.splice( n, 1 )[0].jegyzet;
      if ( hkAsk( L( "<p>A betöltött kidolgozásban a(z) %1. lépés (%2) előtt kézzel módosítottál a képen:</p><p>%3</p><p>Megálljak most, hogy ezt újra megcsinálhasd? A folytatás után a lista onnan megy tovább.</p>",
                     "<p>In the loaded processing the image was modified by hand before step %1 (%2):</p><p>%3</p><p>Stop now so that you can do it again? After you continue, the list goes on from there.</p>", i + 1, step.nev, note ) ) )
         return "pause";
   }

   let item = hkRecipe.elemek.find( e => e.lepes == step.nev.hu && e.jegyzet === undefined );
   if ( !item )
   {
      console.warningln( "** " + L( "A betöltött listában nincs ilyen lépés, ezért itt te döntesz: %1", "The loaded list has no such step, so you decide here: %1", step.nev ) );
      return hkStopped( hkRecipe.mas
         ? L( "A betöltött lista a %1 scripttel készült, és abban nincs ilyen lépés. A választásod után a lista megy tovább.", "The loaded list was made with %1, which has no such step. After your choice the list goes on.", hkRecipe.mas )
         : L( "A betöltött listában nincs ilyen lépés, mert régebbi verzióval készült, vagy akkor ez a lépés nem futott le. A választásod után a lista megy tovább.", "The loaded list has no such step, because it was made with an older version or the step did not run at that time. After your choice the list goes on." ) );
   }
   if ( item.szam === 0 )
      return step.required || step.stretches ? null : { action: "skip" };
   try
   {
      console.show();
      console.noteln( "<end><cbr><br>* " + L( "%1/%2. lépés: %3 - a betöltött választás...", "Step %1 of %2: %3 - loaded choice...", i + 1, hkSteps.length, step.nev ) );
      console.flush();
      CoreApplication.processEvents();
      let variants = step.variants( state );
      let k = i == 0 && !hkOriginal.hasAstrometricSolution && hkRecipeNeedsSPCC( hkRecipe ) ? -1 : hkRecipeVariant( item, variants );
      if ( k < 0 )
         throw new Error( L( "nincs ilyen változat: %1", "there is no such variant: %1", item.nev || item.szam ) );
      console.writeln( "<end><cbr>  " + variants[k].nev );
      console.flush();
      if ( step.points && hkRecipe.pontok )
         hkPoints = Object.assign( { w: state.win.mainView.image.width, h: state.win.mainView.image.height }, hkRecipe.pontok );
      let start = Date.now(), picked = hkCompute( step, variants[k], state, state.win );
      console.noteln( "<end><cbr>* " + L( "Idő: %1 s", "Time: %1 s", ( ( Date.now() - start )/1000 ).toFixed( 1 ) ) );
      return hkNextState( step, state, picked, variants[k], k, null, null, true );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A betöltött választás itt nem futtatható, ezért te döntesz: %1", "The loaded choice cannot be run here, so you decide: %1", e ) );
      return hkStopped( L( "A listában lévő választás itt nem futtatható: %1. A választásod után a lista megy tovább.", "The choice in the list cannot be run here: %1. After your choice the list goes on.", hkEscape( e.message || e ) ) );
   }
}

// ---------------------------------------------------------------------------
// VEZÉRLÉS
// ---------------------------------------------------------------------------

// Egy állapot: { win, stars, stretch, linear, log, starsBack, starless }
function hkDiscard( candidate, keep )
{
   if ( candidate.win && candidate.win !== keep.win )
      hkClose( candidate.win );
   if ( candidate.stars && candidate.stars !== keep.stars )
      hkClose( candidate.stars );
}

function hkCompute( step, variant, state, source )
{
   let result = { win: hkClone( source, "HK_munka" ), stars: state.stars, stretch: state.stretch, dualband: state.dualband, late: state.late, dust: state.dust, starK: state.starK };
   try
   {
      variant.run( result.win, state, result );
   }
   catch ( e )
   {
      hkDiscard( result, state );
      throw e;
   }
   return result;
}

// Az a kivágat, amelyiken a sötét háttér és a fényes köd is rajta van.
function hkMixedCell( M, w, h )
{
   let N = M.N, best = -1, at = { x: 0.5, y: 0.5 };
   w = Math.min( 1, w );
   h = Math.min( 1, h );
   for ( let y = 0; y < N; ++y )
      for ( let x = 0; x < N; ++x )
      {
         let cx = Math.min( 1 - w/2, Math.max( w/2, ( x + 0.5 )/N ) ), cy = Math.min( 1 - h/2, Math.max( h/2, ( y + 0.5 )/N ) );
         let v = M.grid.filter( ( g, i ) => Math.abs( ( i % N + 0.5 )/N - cx ) <= w/2 && Math.abs( ( Math.floor( i/N ) + 0.5 )/N - cy ) <= h/2 );
         let range = v.length ? Math.max.apply( null, v ) - Math.min.apply( null, v ) : 0;
         if ( range > best )
         {
            best = range;
            at = { x: cx, y: cy };
         }
      }
   return at;
}

// A kivágat téglalapja képpontokban; c a közepe a kép arányában (0-1), a széleknél beljebb tolva.
function hkAreaRect( img, c )
{
   let w = Math.min( HK.probaSzelesseg, img.width ), h = Math.min( HK.probaMagassag, img.height );
   return { x: Math.round( Math.min( img.width - w,  Math.max( 0, c.x*img.width - w/2 ) ) ),
            y: Math.round( Math.min( img.height - h, Math.max( 0, c.y*img.height - h/2 ) ) ), w: w, h: h };
}

// A script által ajánlott hely: a kép fényes része, vagy ahol háttér és köd is van (mixed).
function hkAutoArea( img, step )
{
   let M = hkMeasure( img );
   return step.mixed ? hkMixedCell( M, HK.probaSzelesseg/img.width, HK.probaMagassag/img.height ) : hkBrightestCell( M );
}

function hkPreviewSource( state, area )
{
   let img = state.win.mainView.image, r = hkAreaRect( img, area );
   let win = hkClone( state.win, "HK_kivagat" );
   hkCrop( win, r.x, r.y, img.width - r.w - r.x, img.height - r.h - r.y );
   return win;
}

// A teljes kép kerettel; kattintásra vagy húzásra a keret odaugrik.
class HKAreaPanel extends HKPanel
{
   constructor( parent, bitmap, area )
   {
      super( parent, bitmap, { zoom: 0, cx: 0.5, cy: 0.5, refresh: () => {} } );
      this.area = area;
      this.setScaledMinSize( 400, 300 );
      let move = ( x, y ) => {
         let g = this.geometry(), limit = v => Math.min( 1, Math.max( 0, v ) );
         this.area = { x: limit( ( x - g.x )/g.w ), y: limit( ( y - g.y )/g.h ) };
         this.update();
      };
      this.onMouseWheel = () => {};
      this.onMousePress = ( x, y ) => {
         this.drag = true;
         move( x, y );
      };
      this.onMouseMove = ( x, y ) => {
         if ( this.drag )
            move( x, y );
      };
      this.onMouseRelease = () => {
         this.drag = false;
      };
      this.overlay = ( g, q ) => {
         let r = hkAreaRect( this.bitmap, this.area );
         g.pen = new Pen( 0xffffc000, 2 );
         let x0 = Math.round( q.x + r.x*q.s ), x1 = Math.round( q.x + ( r.x + r.w )*q.s );
         let y0 = Math.round( q.y + r.y*q.s ), y1 = Math.round( q.y + ( r.y + r.h )*q.s );
         g.drawLine( x0, y0, x1, y0 );
         g.drawLine( x1, y0, x1, y1 );
         g.drawLine( x1, y1, x0, y1 );
         g.drawLine( x0, y1, x0, y0 );
      };
   }
}

class HKAreaDialog extends Dialog
{
   constructor( i, bitmap, auto, area, canBack )
   {
      super();
      this.choice = { action: "cancel" };
      this.userResizable = true;
      this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + ( i + 1 ) + "/" + hkSteps.length + ". " + hkSteps[i].nev;

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.text = String( L( "<p><b>%1/%2. lépés: %3 - melyik részen próbáljam ki?</b><br/>Ez a lépés lassú, ezért a változatok először csak a keretben lévő részen készülnek el. Kattints a képen arra a részre, amelyik érdekel, aztán indítsd a számolást.</p>",
                                  "<p><b>Step %1 of %2: %3 - which part should be used for the preview?</b><br/>This step is slow, so the variants are first computed only inside the frame. Click the part of the image you are interested in, then start.</p>",
                                  i + 1, hkSteps.length, hkSteps[i].nev ) );

      this.panel = new HKAreaPanel( this, bitmap, area || auto );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, enabled, f ) => {
         let b = new PushButton( this );
         b.text = String( text );
         b.enabled = enabled;
         b.onClick = f;
         buttons.add( b );
         return b;
      };
      let finish = action => () => {
         this.choice = { action: action, area: this.panel.area };
         this.ok();
      };
      add( L( "Vissza az előző lépéshez", "Back to previous step" ), canBack, finish( "back" ) );
      add( L( "Lépés kihagyása", "Skip this step" ), !hkSteps[i].required, finish( "skip" ) );
      add( L( "Ajánlott hely", "Suggested area" ), true, () => {
         this.panel.area = auto;
         this.panel.update();
      } );
      buttons.addStretch();
      add( L( "Megállás, később folytatom", "Pause, continue later" ), true, finish( "pause" ) );
      this.startButton = add( L( "Változatok számolása", "Compute the variants" ), true, finish( "start" ) );
      this.startButton.defaultButton = true;
      add( L( "Mégsem", "Cancel" ), true, () => this.cancel() );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 8;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );
      this.sizer.add( this.panel, 100 );
      this.sizer.add( buttons );
      this.adjustToContents();
      hkFitWindow( this, [ this.panel ], bitmap );
   }
}

// Még a számolás előtt megkérdezi, a kép melyik része érdekel.
function hkPickArea( i, state, canBack, area )
{
   let step = hkSteps[i], win = state.win;
   let auto = hkAutoArea( state.win.mainView.image, step ), bitmap = hkRender( win, state.linear ), dialog;
   try
   {
      do
      {
         dialog = new HKAreaDialog( i, bitmap, auto, area, canBack );
         dialog.execute();
         area = dialog.panel.area;
         dialog.panel.dropCache();
      }
      while ( dialog.choice.action == "cancel" && !hkConfirmQuit() );
   }
   finally
   {
      bitmap.clear();
   }
   return dialog.choice;
}

// A teljes kép a háttérpontokkal. Kattintásra új pont kerül a képre, vagy a meglévő eltűnik.
class HKPointPanel extends HKPanel
{
   constructor( parent, bitmap, points, changed )
   {
      super( parent, bitmap, { zoom: 0, cx: 0.5, cy: 0.5, refresh: () => {} } );
      this.points = points;
      this.setScaledMinSize( 400, 300 );
      this.onMouseWheel = () => {};
      this.onMouseMove = () => {};
      this.onMouseRelease = () => {};
      this.onMousePress = ( x, y ) => {
         let g = this.geometry(), q = { x: ( x - g.x )/g.w, y: ( y - g.y )/g.h };
         if ( !( q.x > 0 && q.x < 1 && q.y > 0 && q.y < 1 ) )
            return;
         let away = p => Math.hypot( ( p.x - q.x )*g.w, ( p.y - q.y )*g.h ), near = this.points.pont.filter( p => away( p ) < 12 );
         if ( near.length )
         {
            // Ha itt köd van, a közeli ellenőrző pontok sem valók ide.
            near.sort( ( a, b ) => away( a ) - away( b ) );
            this.points.pont = this.points.pont.filter( p => p !== near[0] );
            this.points.proba = this.points.proba.filter( p => Math.hypot( p.x - near[0].x, p.y - near[0].y ) > 0.08 );
         }
         else
            this.points.pont = this.points.pont.concat( [ q ] );
         changed();
         this.update();
      };
      this.overlay = ( g, q ) => {
         g.pen = new Pen( 0xff00ff00, 2 );
         for ( let p of this.points.pont )
         {
            let x = Math.round( q.x + p.x*q.w ), y = Math.round( q.y + p.y*q.h ), cut = ( v, size ) => Math.min( size - 1, Math.max( 0, v ) );
            let x0 = cut( x - 6, this.width ), x1 = cut( x + 6, this.width ), y0 = cut( y - 6, this.height ), y1 = cut( y + 6, this.height );
            g.drawLine( x0, y0, x1, y0 );
            g.drawLine( x1, y0, x1, y1 );
            g.drawLine( x1, y1, x0, y1 );
            g.drawLine( x0, y1, x0, y0 );
         }
      };
   }
}

class HKPointDialog extends Dialog
{
   constructor( i, bitmap, points, auto, canBack, find )
   {
      super();
      this.choice = { action: "cancel" };
      this.userResizable = true;
      this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + ( i + 1 ) + "/" + hkSteps.length + ". " + hkSteps[i].nev;

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.text = String( L( "<p><b>%1/%2. lépés: %3 - hol van valódi háttér?</b><br/>A zöld négyzeteket a script tette oda, ahol szerinte nincs köd. Ezekhez igazodik a DBE és a háttér semlegesítése. Kattints egy négyzetre, ha ködön vagy galaxison van: eltűnik. Kattints üres, sötét helyre, ha oda is kell pont. A sarkokba és a szélek mentén is legyen.</p>",
                                  "<p><b>Step %1 of %2: %3 - where is the real background?</b><br/>The script placed the green squares where it sees no nebulosity. DBE and the background neutralization rely on them. Click a square to remove it if it is on a nebula or galaxy. Click an empty dark spot to add one. There should be points in the corners and along the edges too.</p>",
                                  i + 1, hkSteps.length, hkSteps[i].nev ) );
      this.count = new Label( this );
      let show = () => {
         let n = this.panel.points.pont.length;
         this.count.text = String( n < HK.hatterpont.legalabb
            ? L( "Pontok száma: %1. Ez a DBE-hez kevés, legalább %2 kell; így csak a GradientCorrection változatai készülnek el.", "Points: %1. This is too few for DBE, which needs at least %2; only the GradientCorrection variants will be computed.", n, HK.hatterpont.legalabb )
            : L( "Pontok száma: %1", "Points: %1", n ) );
      };
      // A célpont itt is megváltoztatható; a pontok ilyenkor újra keresődnek.
      let kindLabel = new Label( this ), kindRow = new HorizontalSizer;
      kindLabel.text = String( L( "Mi van a képen?", "What is in the image?" ) );
      this.kind = new ComboBox( this );
      for ( let t of HK_TARGETS )
         this.kind.addItem( String( t.nev ) );
      this.kind.currentItem = Math.max( 0, HK_TARGETS.findIndex( t => t.id == hkTarget ) );
      this.kind.onItemSelected = k => {
         hkTarget = HK_TARGETS[k].id;
         auto = find();
         this.panel.points = copy( auto );
         show();
         this.panel.update();
      };
      kindRow.spacing = 8;
      kindRow.add( kindLabel );
      kindRow.add( this.kind );
      kindRow.addStretch();
      let copy = p => ( { pont: p.pont.slice(), proba: p.proba.slice(), w: p.w, h: p.h } );
      this.panel = new HKPointPanel( this, bitmap, copy( points ), show );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, enabled, f ) => {
         let b = new PushButton( this );
         b.text = String( text );
         b.enabled = enabled;
         b.onClick = f;
         buttons.add( b );
         return b;
      };
      let finish = action => () => {
         this.choice = { action: action };
         this.ok();
      };
      add( L( "Vissza az előző lépéshez", "Back to previous step" ), canBack, finish( "back" ) );
      add( L( "Lépés kihagyása", "Skip this step" ), !hkSteps[i].required, finish( "skip" ) );
      this.autoButton = add( L( "Automatikus pontok", "Automatic points" ), true, () => {
         this.panel.points = copy( auto );
         show();
         this.panel.update();
      } );
      this.clearButton = add( L( "Összes törlése", "Remove all" ), true, () => {
         this.panel.points = { pont: [], proba: [], w: points.w, h: points.h };
         show();
         this.panel.update();
      } );
      buttons.addStretch();
      add( L( "Megállás, később folytatom", "Pause, continue later" ), true, finish( "pause" ) );
      this.startButton = add( L( "Változatok számolása", "Compute the variants" ), true, finish( "start" ) );
      this.startButton.defaultButton = true;
      add( L( "Mégsem", "Cancel" ), true, () => this.cancel() );
      show();

      this.sizer = new VerticalSizer;
      this.sizer.margin = 8;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );
      this.sizer.add( kindRow );
      this.sizer.add( this.panel, 100 );
      this.sizer.add( this.count );
      this.sizer.add( buttons );
      this.adjustToContents();
      hkFitWindow( this, [ this.panel ], bitmap );
   }
}

// A háttér kiegyenlítése előtt megmutatja a háttérpontokat, és módosítani is lehet őket.
function hkPickPoints( i, state, canBack )
{
   let image = state.win.mainView.image, find = () => hkFindBackground( image, hkTarget ), auto = find();
   if ( hkRecipe && hkRecipe.pontok )
      hkPoints = Object.assign( { w: image.width, h: image.height }, hkRecipe.pontok );
   if ( !hkPoints || hkPoints.w != image.width || hkPoints.h != image.height )
      hkPoints = auto;
   console.writeln( "<end><cbr>  " + L( "Talált háttérpontok: %1, és %2 az ellenőrzéshez", "Background points found: %1, and %2 for checking", auto.pont.length, auto.proba.length ) );
   let bitmap = hkRender( state.win, state.linear ), dialog;
   try
   {
      do
      {
         dialog = new HKPointDialog( i, bitmap, hkPoints, auto, canBack, find );
         dialog.execute();
         hkPoints = dialog.panel.points;
         auto = find();
         dialog.panel.dropCache();
      }
      while ( dialog.choice.action == "cancel" && !hkConfirmQuit() );
   }
   finally
   {
      bitmap.clear();
   }
   return dialog.choice;
}

function hkApplicable( step, state )
{
   return ( !step.needsStars || state.stars != null ) && ( !step.when || step.when( state ) );
}

// Az állapot a választás után. suggested: a javasolt változat neve, ha mást választott a felhasználó.
function hkNextState( step, state, picked, variant, index, suggested, figures, loaded )
{
   return { action: "next", state: {
      win: picked.win,
      stars: picked.stars,
      stretch: picked.stretch,
      dualband: picked.dualband,
      late: picked.late,
      dust: picked.dust,
      starK: picked.starK,
      linear: state.linear && !step.stretches,
      starless: step.needsStars ? state.win : state.starless,
      starsBack: !!step.needsStars || !!state.starsBack,
      log: state.log.concat( [ suggested == null && !loaded
                               ? L( "%1: %2 (javasolt)", "%1: %2 (recommended)", step.nev, variant.nev )
                               : L( "%1: %2", "%1: %2", step.nev, variant.nev ) ] ),
      rec: state.rec.concat( [ { nev: step.nev, v: variant.nev, sorszam: index + 1, leiras: variant.leiras, meres: figures, javaslat: suggested } ] )
   } };
}

// area: a kivágat közepe a kép arányában; csak a kivágaton próbáló lépéseknél kell.
function hkRunStep( i, state, canBack, area )
{
   let step = hkSteps[i];
   console.show();
   console.noteln( "<end><cbr><br>* " + L( "%1/%2. lépés: %3 - változatok számolása...", "Step %1 of %2: %3 - computing variants...", i + 1, hkSteps.length, step.nev ) );
   console.flush();
   CoreApplication.processEvents();

   let started = Date.now(), before = Object.assign( {}, hkTime );
   let M = hkMeasure( state.win.mainView.image );
   let variants = step.variants( state );
   let suggestion = null, figures = null, usable = [];

   let source = state.win, results = [], bitmaps = [], choice, picked = null;
   try
   {
      if ( step.crop )
         source = hkPreviewSource( state, area );
      // Közös megjelenítési nyújtás, hogy a változatok összehasonlíthatók legyenek.
      let shared = ( state.linear && !step.ownStretch ) ? hkStretchParams( M, 0.20 ) : null;
      for ( let v of variants )
      {
         console.writeln( "<end><cbr>  " + v.nev );
         console.flush();
         CoreApplication.processEvents();
         let r;
         try
         {
            r = hkCompute( step, v, state, source );
         }
         catch ( e )
         {
            if ( !v.optional )
               throw e;
            console.warningln( "** " + L( "Ez a változat kimarad: %1 - %2", "This variant is left out: %1 - %2", v.nev, e ) );
            continue;
         }
         usable.push( v );
         results.push( r );
         bitmaps.push( hkRender( r.win, state.linear && !step.stretches, shared ) );
      }

      variants = usable;
      suggestion = step.suggest( M, state, variants, results );
      suggestion.index = Math.min( suggestion.index, variants.length - 1 );
      figures = hkPrintFigures( () => step.meres ? step.meres( variants, results ) : step.adat ? hkFigures( step.adat, variants.map( v => v.nev ), [ { cim: "", images: results.map( r => r.win.mainView.image ) } ],
                                                                 { M: M, image: state.win.mainView.image, base: state.win.mainView.image } ) : null );

      // Mire ment el az idő? Ebből látszik, ha egy lépés lassú.
      let sec = ms => ( ms/1000 ).toFixed( 1 ), all = Date.now() - started, run = hkTime.run - before.run, meas = hkTime.measure - before.measure, copy = hkTime.copy - before.copy;
      console.noteln( "<end><cbr>* " + L( "Idő: %1 s (folyamatok: %2 s, mérések: %3 s, képmásolás: %5 s, egyéb: %4 s)", "Time: %1 s (processes: %2 s, measurements: %3 s, copying images: %5 s, other: %4 s)",
                                          sec( all ), sec( run ), sec( meas ), sec( Math.max( 0, all - run - meas - copy ) ), sec( copy ) ) );

      let next = null, after = results[suggestion.index];
      if ( step.needsStars )
         after = Object.assign( {}, after, { starless: state.win, starsBack: true } );
      for ( let j = i + 1; j < hkSteps.length && next == null; ++j )
         if ( hkApplicable( hkSteps[j], after ) )
            next = hkSteps[j].nev;

      let dialog;
      do
      {
      dialog = new HKDialog( { szam: i + 1, osszes: hkSteps.length, step: step, bitmaps: bitmaps,
                                   variants: variants, suggestion: suggestion, next: next, canBack: canBack } );
      dialog.execute();
      choice = dialog.choice;
      for ( let p of dialog.panels )
         p.dropCache();
      }
      while ( choice.action == "cancel" && !hkConfirmQuit() );   // meggondolta magát: ugyanaz az ablak jön vissza

      if ( choice.action == "pick" )
      {
         if ( step.crop )
         {
            console.writeln( "<end><cbr>  " + L( "A kiválasztott változat a teljes képen: %1", "Applying your choice to the full image: %1", variants[choice.index].nev ) );
            console.flush();
            CoreApplication.processEvents();
            picked = hkCompute( step, variants[choice.index], state, state.win );
         }
         else
            picked = results[choice.index];
      }
   }
   finally
   {
      for ( let b of bitmaps )
         b.clear();
      for ( let r of results )
         if ( r !== picked )
            hkDiscard( r, state );
      if ( source !== state.win )
         hkClose( source );
   }

   if ( picked == null )
      return { action: choice.action };

   return hkNextState( step, state, picked, variants[choice.index], choice.index, suggestion.index == choice.index ? null : variants[suggestion.index].nev, figures );
}

function hkShow( win, id )
{
   let i = hkWindows.indexOf( win );
   if ( i >= 0 )
      hkWindows.splice( i, 1 );   // innentől a felhasználóé, nem zárjuk be
   while ( !ImageWindow.windowById( id ).isNull )
      id += "_";
   win.mainView.id = id;
   win.show();
   if ( typeof win.zoomToFit == "function" )
      win.zoomToFit();
}

// A választások szöveges naplója, hogy később megismételhető legyen a feldolgozás.
function hkReport( state, src, result )
{
   let two = n => ( n < 10 ? "0" : "" ) + n, d = new Date;
   let t = [ HK_TITLE + " " + HK_VERSION, HK_LINK, "",
             L( "Dátum: %1", "Date: %1", d.getFullYear() + "-" + two( d.getMonth() + 1 ) + "-" + two( d.getDate() ) + " " + two( d.getHours() ) + ":" + two( d.getMinutes() ) ),
             L( "Kész kép: %1", "Result: %1", result ), L( "Felhasznált kép: %1", "Image used: %1", src.mainView.id + ( src.filePath ? "  (" + String( src.filePath ).replace( /^.*[\/\\]/, "" ) + ")" : "" ) ) ];
   t.push( "", L( "Választások (a * jelnél mást választottál, mint a javaslat):", "Choices (* marks where you chose something other than the recommendation):" ) );
   state.rec.forEach( e => {
      if ( e.jegyzet )
         return t.push( "  -- " + e.jegyzet );
      let count = hkSteps.findIndex( q => q.nev.hu == e.nev.hu ) + 1, n = ( count < 10 ? " " : "" ) + count + ". ";
      if ( e.v == null )
         return t.push( "  " + n + e.nev + ": " + L( "kihagyva", "skipped" ) );
      t.push( ( e.javaslat == null ? "  " : "* " ) + n + e.nev + ": " + e.v + ( e.javaslat == null ? "" : "  [" + L( "javaslat: %1", "recommended: %1", e.javaslat ) + "]" ) );
      if ( e.leiras && String( e.leiras ) != "" )
         t.push( "        " + e.leiras );
      if ( e.meres )
         for ( let line of e.meres() )
            t.push( "          " + line );
   } );
   return t.concat( hkRecipeLines( state ) ).map( String );
}

// UTF-8 szövegfájl. A kiírás után a méretből látszik, jó kódolással ment-e ki; ha nem, bájtonként írja újra.
function hkWriteText( path, lines )
{
   let bytes = unescape( encodeURIComponent( lines.join( "\n" ) + "\n" ) );
   let write = list => {
      let f = new File;
      f.createForWriting( path );
      try
      {
         for ( let s of list )
            f.outTextLn( s );
      }
      finally
      {
         f.close();
      }
   };
   write( lines );
   let size = -1;
   try
   {
      size = new FileInfo( path ).size;
   }
   catch ( e )
   {
      // nem ellenőrizhető
   }
   // A sorvég rendszerenként egy vagy két bájt.
   if ( size > 0 && size != bytes.length && size != bytes.length + lines.length )
      write( bytes.replace( /\n$/, "" ).split( "\n" ) );
}

// Az eredeti kép mappájába menti a naplót; ha ott nem lehet, megkérdezi, hová kerüljön. A fájl útvonala, vagy null.
function hkSaveReport( lines, src, baseId )
{
   let two = n => ( n < 10 ? "0" : "" ) + n, d = new Date;
   let name = baseId + "_" + hkShortTitle( HK_TITLE ) + L( "_valasztasok_", "_choices_" ) + d.getFullYear() + two( d.getMonth() + 1 ) + two( d.getDate() ) + "_" + two( d.getHours() ) + two( d.getMinutes() ) + two( d.getSeconds() ) + ".txt";
   let file = src.filePath;
   if ( file )
      try
      {
         let dir = File.extractDrive( file ) + File.extractDirectory( file );
         let path = dir + ( /[\/\\]$/.test( dir ) ? "" : "/" ) + name;
         hkWriteText( path, lines );
         return path;
      }
      catch ( e )
      {
         console.warningln( "** " + e );
      }
   try
   {
      let s = new SaveFileDialog;
      s.caption = String( L( "Hová mentsem a választásaid listáját?", "Where should the list of your choices be saved?" ) );
      s.filters = [ [ String( L( "Szövegfájl", "Text file" ) ), "*.txt" ] ];
      s.initialPath = name;
      if ( s.execute() )
      {
         hkWriteText( s.filePath, lines );
         return s.filePath;
      }
   }
   catch ( e )
   {
      console.warningln( "** " + e );
   }
   return null;
}

// A kész képek sem asztrometriai megoldást, sem FITS-kulcsszavakat nem kapnak: ezek visszaírása a végén
// lefagyaszthatja a PixInsightot. Az asztrometriát az ImageSolver bármikor pótolja.
function hkFinish( state, baseId, src )
{
   console.show();
   console.noteln( "<end><cbr><br>* " + L( "Kész. A választásaid:", "Done. Your choices:" ) );
   for ( let line of state.log )
      console.writeln( "  - " + line );

   let extra = "";
   if ( state.linear )
      extra += "<p>" + L( "A kép még lineáris, ezért sötétnek látszik. Megnézéséhez használd az STF automatikus nyújtását.", "The image is still linear, so it looks dark. Use the STF auto stretch to view it." ) + "</p>";
   if ( state.stars && !state.starsBack )
      extra += "<p>" + L( "A csillagokat még nem tettük vissza, ezek külön képen vannak.", "The stars have not been put back; they are in a separate image." ) + "</p>";
   if ( state.starless )
      hkShow( state.starless, baseId + L( "_csillagtalan", "_starless" ) );
   if ( state.stars )
      hkShow( state.stars, baseId + L( "_csillagok", "_stars" ) );
   hkShow( state.win, baseId + L( "_kidolgozott", "_processed" ) );
   state.win.bringToFront();
   let report = hkSaveReport( hkReport( state, src, state.win.mainView.id ), src, baseId );
   if ( report )
      console.noteln( "<end><cbr>* " + L( "A választásaid ide kerültek: %1", "Your choices were saved to: %1", report ) );
   extra += "<p>" + ( report ? L( "A választásaid listája: %1", "List of your choices: %1", report )
                             : L( "A választásaid listája nem készült el, de a konzolon olvasható.", "The list of your choices was not saved, but you can read it in the console." ) ) + "</p>";
   ( new MessageBox( "<p>" + L( "Elkészült: <b>%1</b>", "Finished: <b>%1</b>", state.win.mainView.id ) + "</p>" + extra +
                     "<p>" + L( "Még nincs elmentve; a File menüben mentheted. Az eredeti kép változatlan.", "It is not saved yet; save it from the File menu. The original image is unchanged." ) + "</p>",
                     HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
}

// Amíg a felhasználó nem választott nyelvet, a hibaüzenet mindkét nyelven megjelenik.
function hkBoth( text )
{
   if ( hkLangChosen || !( text instanceof HKText ) )
      return String( text );
   let saved = hkLang;
   try
   {
      return [ "hu", "en" ].map( l => {
         hkLang = l;
         return "<p>" + text + "</p>";
      } ).join( "" );
   }
   finally
   {
      hkLang = saved;
   }
}

function hkError( text )
{
   ( new MessageBox( hkBoth( text ), HK_TITLE, StdIcon.Error, StdButton.Ok ) ).execute();
}

function hkAsk( text )
{
   return ( new MessageBox( hkBoth( text ), HK_TITLE, StdIcon.Question, StdButton.Yes, StdButton.No ) ).execute() == StdButton.Yes;
}

function hkConfirmQuit()
{
   return hkAsk( L( "Biztosan kilépsz? Az eddigi választásaid elvesznek, az eredeti kép változatlan marad.", "Do you really want to quit? Your choices so far will be lost; the original image stays unchanged." ) );
}

// Az ellenőrzések. A feldolgozandó kép, vagy semmi, ha nem lehet elkezdeni.
function hkChooseSource()
{
   let src = ImageWindow.activeWindow;
   if ( !src || src.isNull )
      return hkError( L( "Nincs megnyitott kép. Nyisd meg a színes mastert, és indítsd újra a scriptet.", "No image is open. Open the color master and start the script again." ) );
   if ( src.mainView.image.numberOfChannels < 3 )
      return hkError( L( "Ez mono kép. A script összeállított, színes (RGB) képpel dolgozik. Ha OSC kamerával készült, előbb debayerezd; mono szűrős képhez a Guided Mono Processing való.", "This is a mono image. The script works with a stacked color (RGB) image. If it comes from an OSC camera, debayer it first; for mono filter data use Guided Mono Processing." ) );

   let missing = [];
   for ( let t of [ [ "BlurXTerminator", () => new BlurXTerminator ],
                    [ "NoiseXTerminator", () => new NoiseXTerminator ],
                    [ "StarXTerminator", () => new StarXTerminator ] ] )
      try
      {
         t[1]();
      }
      catch ( e )
      {
         missing.push( t[0] );
      }
   if ( missing.length > 0 )
      return hkError( L( "Nem találom ezt a kiegészítőt: %1", "Cannot find this add-on: %1", missing.join( ", " ) ) );

   if ( hkMeasure( src.mainView.image ).med > 0.10 &&
        !hkAsk( L( "Ez a kép már nyújtottnak látszik, a script viszont lineáris képre készült. Folytassam így is?", "This image already looks stretched, but the script is made for linear images. Continue anyway?" ) ) )
      return;

   return src;
}

function hkMain()
{
   CoreApplication.ensureMinimumVersion( 1, 9, 4 );
   hkLoadLanguage();

   let back = hkTryResume();
   if ( back === false )
      return;
   let src = back ? back.src : hkChooseSource();
   if ( !src )
      return;

   let baseId = back ? back.baseId : src.mainView.id;
   if ( !back )
   {
      hkOriginal = src;
      hkRecipe = null;
      hkPoints = null;
      hkTemps = [];
      if ( !hkStart( src ) )
         return;
   }
   let history = [];   // { i, state } - ide lehet visszalépni
   try
   {
      let state = back ? back.state : { win: hkClone( src, "HK_munka" ), stars: null, stretch: null, dualband: hkIsDualband( src ), dust: false,
                    linear: true, log: [], rec: [], starless: null, starsBack: false };
      if ( !back && hkRecipe )
      {
         let note = L( "Betöltött választások: %1", "Loaded choices: %1", hkRecipe.fajl.replace( /^.*[\/\\]/, "" ) );
         state.log.push( note );
         state.rec.push( { jegyzet: note } );
      }
      let i = back ? back.i : 0, area = null;   // a kiválasztott hely a következő ilyen lépésnél is megmarad
      while ( i < hkSteps.length )
      {
         if ( !hkApplicable( hkSteps[i], state ) )
         {
            ++i;
            continue;
         }
         let r;
         try
         {
            let auto = hkReplay( i, state );
            if ( auto == "pause" )
               r = { action: "pause" };
            else if ( auto )
               r = auto;
            else
               r = hkSteps[i].crop ? hkPickArea( i, state, history.length > 0, area ) : hkSteps[i].points ? hkPickPoints( i, state, history.length > 0 ) : null;
            if ( r && r.area )
               area = r.area;
            if ( !r || r.action == "start" )
               r = hkRunStep( i, state, history.length > 0, area );
         }
         catch ( e )
         {
            console.criticalln( "<end><cbr>*** " + hkSteps[i].nev + ": " + e );
            // A nyújtás nélkül a későbbi lépéseknek nincs értelme.
            if ( hkSteps[i].stretches ||
                 !hkAsk( L( "<p>Hiba ennél a lépésnél: %1</p><p>%2</p><p>Kihagyjam, és menjek tovább?</p>",
                            "<p>Error in this step: %1</p><p>%2</p><p>Skip it and continue?</p>", hkSteps[i].nev, e ) ) )
               throw e;
            r = { action: "skip" };
         }

         if ( r.action == "area" )
            continue;   // ugyanez a lépés újra, másik hellyel
         if ( r.action == "next" )
         {
            history.push( { i: i, state: state } );
            state = r.state;
            ++i;
         }
         else if ( r.action == "skip" )
         {
            history.push( { i: i, state: state } );
            state = Object.assign( {}, state, { log: state.log.concat( [ L( "%1: kihagyva", "%1: skipped", hkSteps[i].nev ) ] ),
                                                rec: state.rec.concat( [ { nev: hkSteps[i].nev, v: null } ] ) } );
            ++i;
         }
         else if ( r.action == "back" )
         {
            hkRecipe = null;   // aki visszalép, maga akar dönteni
            let h = history.pop();
            hkDiscard( state, h.state );
            state = h.state;
            i = h.i;
         }
         else if ( r.action == "stop" )
            break;
         else if ( r.action == "pause" )
         {
            if ( hkTryPause( state, i, src, baseId, back ) )
               return;
         }
         else   // Mégsem, vagy bezárt ablak; a kérdésre már igennel felelt
            return;
      }
      hkFinish( state, baseId, src );
      hkForget( back );
      hkCleanPause();
   }
   catch ( e )
   {
      console.criticalln( "<end><cbr>*** " + e );
      hkError( L( "<p>A script leállt:</p><p>%1</p><p>Az eredeti kép változatlan.</p>",
                  "<p>The script stopped:</p><p>%1</p><p>The original image is unchanged.</p>", e ) );
   }
   finally
   {
      for ( let w of hkWindows.slice() )
         hkClose( w );
   }
}

hkMain();
