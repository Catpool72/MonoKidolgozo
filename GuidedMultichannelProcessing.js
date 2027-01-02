// ============================================================================
// GuidedMultichannelProcessing.js - kérdezve vezetett kidolgozás több szűrő képeiből
//
// Az éles, tiszta H-alfa (vagy H-alfa + OIII) adja a kép részletét, a kissé
// elmosott csatornák a színét; a csillagok a végén, külön kerülnek vissza.
// Minden lépésnél több változatot mutat egymás mellett, megjelöli, melyiket
// javasolja és miért, majd a választásoddal megy tovább.
//
// Kell hozzá: PixInsight 1.9.4 vagy újabb, BlurXTerminator, NoiseXTerminator,
// StarXTerminator. Bemenet: lineáris, egymásra regisztrált mono masterek
// (H-alfa, SII, OIII), és ha van, egy RGB kép a csillagokhoz.
// Az eredeti képekhez nem nyúl, végig másolaton dolgozik.
//
// Leírás, új változatok, hibajelzés: https://github.com/Catpool72/MonoKidolgozo
//
// A képet kizárólag PixInsight-folyamatok módosítják, mindig a teljes képen.
// Nincs benne pixelpótlás vagy retusálás. PixelMath itt van: a csillagok
// kivonása és "screen" visszatétele, a részletkép (max) és a paletta.
// ============================================================================

#engine v8

#feature-id    GuidedMultichannelProcessing : Utilities > Guided Processing > Guided Multichannel Processing
#feature-info  Guided step-by-step processing of linear narrowband masters (H-alpha, SII, OIII) with side-by-side variants (user interface in Hungarian and English).

var HK_TITLE   = "Guided Multichannel Processing";
var HK_VERSION = "1.31";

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
   noisex:   [ 0.35, 0.50, 0.70 ],   // zajszűrés a lineáris, csillagtalan képen
   // Nyújtás: [ a háttér (medián) célszintje, a legfényesebb 1% határának célszintje ]
   nyujtas:  [ [ 0.14, 0.46 ], [ 0.17, 0.55 ], [ 0.21, 0.63 ] ],
   // Fényes részek görbével: [ bemenet, kimenet ] pontok, enyhe és erős változat
   csucs: [
      [ [ 0, 0 ], [ 0.45, 0.45 ], [ 0.62, 0.60 ], [ 0.78, 0.71 ], [ 0.90, 0.79 ], [ 0.97, 0.87 ], [ 1, 0.96 ] ],
      [ [ 0, 0 ], [ 0.40, 0.40 ], [ 0.58, 0.55 ], [ 0.75, 0.65 ], [ 0.88, 0.71 ], [ 0.96, 0.79 ], [ 1, 0.92 ] ]
   ],
   hdr:      [ 8, 6 ],               // HDRMultiscaleTransform rétegszám: több réteg = enyhébb hatás
   lhe:      [ 0.25, 0.50 ],         // LocalHistogramEqualization mértéke
   vegsoZaj: [ 0.10, 0.35, 0.70 ],   // zajszűrés a nyújtott képen
   zold:     [ 0.50, 0.75, 1.00 ],   // SCNR mértéke
   szin:     [ 0.58, 0.68 ],         // telítettség: a görbe közepe (0,50) ide emelkedik
   elmosas:  [ 2, 4, 7 ],            // Convolution StdDev a színes képen
   hatterszin: [ 0.35, 0.35 ],       // sötétkék háttér: vörös csökkentése, kék emelése
   arnyalat: 0.60,                   // barna por, kék háttér: ColorSaturation mértéke
   voros:    0.45,                   // H-alfa + SII: a SII súlya a vörös ködnél
   porfeny:  [ 0.30, 0.55 ],         // porfelhők világosítása
   lila:     [ 0.50, 1.00 ],         // a lila kivétele: SCNR mértéke az invertált képen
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
   reszletkep: { racs: [ 32, 24 ], emel: 0.02, por: 0.15, legalabb: 0.05, zaj: 1.25, porhatar: 0.15 },   // mérőrács, ennyi világosodás számít, a legsötétebb rész aránya; az ajánláshoz: legkevesebb új köd, legnagyobb szemcse és porvilágosodás
   halofeny: { racs: [ 48, 32 ], kuszob: 0.10, legalabb: 8, legfeljebb: 0.5, jel: 0.02, marad: 0.85, eros: 0.06 },   // a célpont körüli halvány fény: mérőrács, ennyivel fényesebb a célpont a háttérnél, legkevesebb és legnagyobb terület, legkisebb mérhető jel, ennyi maradjon meg belőle, e fölötti ingadozás már erős átmenet
   dbe:      { fok: 2.5, simitas: 0.25, kicsi: 0.05, szin: 1.5, tures: [ 1.3, 0.012 ] },   // fok: hol áll a kíméletességi sorrendben; simítás ködnél és kis célpontnál; a színeltérés súlya; ennyivel lehet rosszabb a legjobbnál egy kíméletesebb változat
   sarok:    0.03,                   // ekkora különbség a sarkok közt már háttérátmenet
   sarokszin: 0.80,                  // színátmenet: ennyi részére csökkenjen a sarkok eltérése
   atmenet:  0.06,                   // részletkép: ekkora fölénytől számít a másik csatorna
   lilafolt: 0.03,                   // ennyi lilás képpont már zavaró
   zajhatar: 0.003,                  // utolsó zajszűrés: efölött a közepes a javaslat
   csillagszin: [ 0.40, 0.52, 0.65 ],   // csillagok színe: ekkorára nő a 0,25-ös telítettség
   hattertelites: [ 0.50, 0.25, 0.05 ],   // háttér maszkkal: ennyi részére csökken a háttér színessége
   maszk:    [ 1.5, 5 ],             // a maszk a háttérzaj ennyiszeresénél kezdődik, illetve teljes
   maszkSimit: [ 5, 10 ],            // a maszk elmosása (StdDev) a küszöb előtt és után
   hatterfolt: 0.004,                // ekkora színeltéréstől zavaró a háttér foltossága
   derenges: 0.16,                   // a kép ekkora részén van halvány átmenet: ez por vagy halvány köd is lehet
   csillagtelites: 0.40,             // legalább ennyire legyenek színesek a csillagok
   sotetresz: 0.02,                  // ennyi majdnem fekete rész alatt van hely az erősebb kontrasztnak
   lassuLRGB: 2500,                  // ennyi ezredmásodperc fölött próbál gyorsabb előnézetet
   rgbKalibral: false,               // az RGB csillagkép kalibrálása; a kezdőablakban kapcsolható
   kitolt:   0.35,                   // a köd ennyi részt tölt ki: kevesebb csillag
   csillagRGB: [ 0.20, 0.38, 0.55, 0.72 ],   // RGB csillagok fényessége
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

// A FITS-kulcsszavakat sem kapják meg, mert azokban is lehet asztrometria.
// Az asztrometriai megoldás másolása több másodperc is lehet, ezért a munkapéldányok nem kapják meg;
// a kész képekre a hkSolution teszi rá.
function hkClone( src, id )
{
   let start = Date.now(), img = src.mainView.image;
   let n = img.numberOfChannels == 1 ? 1 : 3;
   let win = new ImageWindow( img.width, img.height, n, 32, true, n == 3, id );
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
   let k = image.numberOfChannels == 1 ? 0 : 1;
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
   test( ( t, d ) => image.sample( d, t, k ),         H, W );
   test( ( t, d ) => image.sample( W - 1 - d, t, k ), H, W );
   test( ( t, d ) => image.sample( t, d, k ),         W, H );
   test( ( t, d ) => image.sample( t, H - 1 - d, k ), W, H );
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

function hkFindBackground( images, target )
{
   images = images.map( hkReader );
   let W = images[0].width, H = images[0].height, R = hkPointRadius( W, H ), nx = Math.round( 24*Math.sqrt( W/H ) ), ny = Math.round( 24*Math.sqrt( H/W ) );
   let edge = Math.ceil( 1.5*R ) + 2, cells = [];
   let limit = ( v, size ) => Math.round( Math.min( size - 1 - edge, Math.max( edge, v ) ) );
   for ( let b = 0; b < ny; ++b )
      for ( let a = 0; a < nx; ++a )
      {
         let best = null;
         for ( let [ u, v ] of [ [ 0.5, 0.5 ], [ 0.25, 0.25 ], [ 0.75, 0.25 ], [ 0.25, 0.75 ], [ 0.75, 0.75 ] ] )
         {
            let x = limit( ( a + u )*W/nx, W ), y = limit( ( b + v )*H/ny, H ), p = images.map( q => hkPatch( q, x, y, R ) );
            let clean = Math.max( ...p.map( q => q.csucs/Math.max( q.szoras, 1.0e-9 ) ) );
            if ( clean < HK.hatterpont.csillag && ( !best || clean < best.clean ) )
               best = { x: x, y: y, a: a, b: b, clean: clean, w: p.map( q => q.feny ), v: 0, d: -1.0e9, e: -1.0e9, low: 1.0e9 };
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
   let small = target == "galaxis" || target == "halmaz", high = HK.hatterpont.hatar[target] || HK.hatterpont.hatar.auto;
   for ( let n = 0; n < images.length; ++n )
   {
      let values = cells.map( c => c.w[n] ), weights = values.map( () => 1 ), rest = null, spread = 0;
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
      // d: eltérés a felülettől a háttér saját szórásában; e: ugyanez, de a nagyon sima háttér nem teszi túl szigorúvá.
      let order = hkSort( values.slice() ), floor = Math.max( spread, 0.05*( hkQuantile( order, 0.95 ) - hkQuantile( order, 0.05 ) ) );
      cells.forEach( ( c, i ) => {
         // Több csatornánál a ködösebb számít; low: a sötét porsávokhoz a legsötétebb.
         c.d = Math.max( c.d, rest[i]/spread );
         c.e = Math.max( c.e, rest[i]/floor );
         c.low = Math.min( c.low, rest[i]/spread );
         c.v += values[i]/spread;
      } );
   }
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
   let bottom = small ? -1000 : HK.hatterpont.also, pass = limit => cells.filter( c => c.d < limit && c.low > bottom ), good = pass( high );
   // Több csatornánál ritkább az a hely, ahol mindegyik sötét, ezért ott tovább enged.
   for ( let k = 0; k < ( images.length > 1 ? 7 : 4 ) && good.length < HK.hatterpont.eleg; ++k )
   {
      if ( images.length > 1 )
         bottom *= 1.15;
      good = pass( high *= 1.25 );
   }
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
         let near = cells.filter( c => inside( c ) && c.e < HK.hatterpont.szel && c.low > bottom ).sort( ( p, r ) => p.d - r.d );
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

// Mennyire egyenletes a háttér? Az ellenőrző pontokon mér, amelyeket a DBE nem látott.
// feny, szin: a pontok szórása a megjelenítés fényességében; a zöld-lila és a sárga-kék irány közül a rosszabb.
function hkPointSpread( image, M )
{
   let list = hkPoints.proba.length >= HK.hatterpont.legalabb ? hkPoints.proba : hkPoints.pont;
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   let back = image.numberOfChannels < 3 ? [ 0 ] : hkBackColor( M ), mean = back.reduce( ( a, b ) => a + b, 0 )/back.length;
   let v = hkPointValues( hkReader( image ), list ).map( c => c.map( ( q, k ) => Math.mtf( m, Math.min( 1, Math.max( 0, ( q - back[k] + mean - c0 )/( 1 - c0 ) ) ) ) ) );
   let range = a => {
      hkSort( a );
      return hkQuantile( a, 0.95 ) - hkQuantile( a, 0.05 );
   };
   return { feny: range( v.map( c => c.reduce( ( a, b ) => a + b, 0 )/c.length ) ),
            szin: v[0].length < 3 ? 0 : Math.max( range( v.map( c => c[1] - ( c[0] + c[2] )/2 ) ), range( v.map( c => c[0] - c[2] ) )/2 ) };
}

// A képek, amelyeken a háttérpontokat keresi: mind, amelynek saját gradiens lépése van.
function hkPointImages( state )
{
   return [ "H", "S", "O" ].filter( k => !!state.w[k] ).map( k => state.w[k].mainView.image );
}

// Ennek a lépésnek a képe, erre rajzolja a pontokat.
function hkPointWindow( state, step )
{
   return state.w[step.channel];
}

// A háttér kivonása a mintapontok alapján (DynamicBackgroundExtraction).
function hkDBE( win )
{
   let image = win.mainView.image;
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
   P.targetCorrection = DynamicBackgroundExtraction.Subtract;
   P.normalize = true;
   P.discardModel = true;
   P.replaceTarget = true;
   hkExecute( P, win );
}

// Ha ehhez a képmérethez még nincs pont, megkeresi őket. Ha a felhasználó törölte mindet, az az ő döntése.
function hkEnsurePoints( state )
{
   let images = hkPointImages( state );
   if ( hkRecipe && hkRecipe.pontok )
      hkPoints = Object.assign( { w: images[0].width, h: images[0].height }, hkRecipe.pontok );
   if ( !hkPoints || hkPoints.w != images[0].width || hkPoints.h != images[0].height )
      hkPoints = hkFindBackground( images, hkTarget );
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

// Az ellenőrző pontok alapján dönt, ezeket a DBE sem látta. old: a képből számolt, GradientCorrectionre szabott ajánlás.
// Ha a köd kitölti a képet, a pontok egy része halvány ködön is lehet, ezért ott csak nagy különbségnél tér el tőle.
// A változatok mérése a pontokban. Az ajánlás és a táblázat is ezt használja, ezért csak egyszer számolja ki.
var hkPointResult = null;
function hkPointResults( images, variants )
{
   if ( !hkPointResult || hkPointResult.variants !== variants || hkPointResult.pont !== hkPoints )
   {
      let M = images.map( hkMeasure );
      hkPointResult = { variants: variants, pont: hkPoints, M: M, q: images.map( ( v, k ) => hkPointSpread( v, M[k] ) ), kept: hkHaloKept( images ) };
   }
   return hkPointResult;
}

function hkAdvise( old, images, variants )
{
   if ( !hkPointsFit( images[0] ) || hkPoints.proba.length < HK.hatterpont.legalabb )
      return old;
   let result = hkPointResults( images, variants ), base = result.M[0], q = result.q, kept = result.kept;
   let score = q.map( ( v, k ) => result.M[k].zero > base.zero + 0.0005 ? Infinity : v.feny + HK.dbe.szin*v.szin );
   let color = images[0].numberOfChannels >= 3, n = ( v, f ) => ( 100*q[v][f] ).toFixed( 1 );
   let figures = k => color ? L( "fényesség: %1 helyett %2, szín: %3 helyett %4", "brightness: %2 instead of %1, color: %4 instead of %3", n( 0, "feny" ), n( k, "feny" ), n( 0, "szin" ), n( k, "szin" ) )
                            : L( "%1 helyett %2", "%2 instead of %1", n( 0, "feny" ), n( k, "feny" ) );
   let clear = hkTarget == "galaxis" || hkTarget == "halmaz" || hkTarget == "kod";
   if ( !clear )
   {
      let k = variants.findIndex( v => v.fok == HK.dbe.fok );
      return k > 0 && score[k] < 0.6*score[old.index] && q[0].feny > HK.sarok
         ? { index: k, miert: L( "a köd nagy részt kitölt, de ez sokkal jobban kiegyenlíti a hátteret a többi változatnál (%1 az ellenőrző pontokon). Nézd meg, hogy a pontok valóban háttéren vannak-e, és megmaradt-e a halvány köd", "the nebula fills much of the frame, but this evens out the background much better than the other variants (%1 at the check points). Check that the points really are on background and that the faint nebulosity survives", figures( k ) ) }
         : old;
   }
   // Ami a célpont körüli halvány fényt elviszi, az csak akkor jöhet szóba, ha nélküle erős átmenet maradna.
   let all = score, lost = null, few = i => false, percent = i => Math.max( 0, Math.round( 100*kept[i] ) );
   if ( kept )
   {
      // Az egyenletes lejtés nem tudja követni a ködöt, ezért az mindig megengedett, és hozzá képest számít a veszteség.
      let even = variants.findIndex( v => v.fok == 1 ), limit = HK.halofeny.marad*( even < 0 ? 1 : Math.min( 1, Math.max( 0, kept[even] ) ) );
      few = i => ( variants[i].fok || 0 ) > 1 && kept[i] < limit;
      let gentle = score.map( ( v, i ) => few( i ) ? Infinity : v ), a = Math.min( ...score ), b = Math.min( ...gentle );
      if ( !( b > HK.halofeny.eros && b > 2*a ) )
      {
         score = gentle;
         if ( b > a )
            lost = all.indexOf( a );
      }
   }
   let best = Math.min( ...score ), order = variants.map( ( v, k ) => k ).sort( ( a, b ) => ( variants[a].fok || 0 ) - ( variants[b].fok || 0 ) );   // a kíméletesebb elöl
   let k = order.find( i => score[i] <= Math.max( HK.dbe.tures[0]*best, best + HK.dbe.tures[1] ) );
   if ( k === undefined )
      return old;
   let answer = k == 0
      ? { index: 0, miert: q[0].feny < 0.05
         ? L( "a háttér már egyenletes: az ellenőrző pontokon csak %1 egységnyit ingadozik, és a többi változat sem javít rajta sokat", "the background is already even: it varies by only %1 at the check points, and the other variants hardly improve on that", n( 0, "feny" ) )
         : L( "a háttér az ellenőrző pontokon ingadozik (%1), de ezen egyik változat sem javít sokat. Lehet, hogy néhány pont ködön van: a „Pontok módosítása” gombbal ellenőrizheted", "the background varies at the check points (%1), but none of the variants improves this much. Some points may be on nebulosity: check them with “Edit the points”", n( 0, "feny" ) ) }
      : { index: k, miert: L( "ez a legkíméletesebb változat, amely jól kiegyenlíti a hátteret (ingadozás az ellenőrző pontokon: %1). Nézd meg, hogy a halvány köd megmarad-e", "this is the gentlest variant that evens out the background well (variation at the check points: %1). Check that the faint nebulosity survives", figures( k ) ) };
   if ( lost !== null && lost != k )
      answer.miert = L( "%1. A(z) „%2” egyenletesebb lenne, de a célpont körüli halvány fényből csak %3% maradna meg", "%1. “%2” would be more even, but it would keep only %3% of the faint light around the target", answer.miert, variants[lost].nev, percent( lost ) );
   else if ( few( k ) )
      answer.miert = L( "%1. A célpont körüli fényből %2% marad meg, de ennek nagy része valószínűleg maga az erős átmenet volt. Nézd meg, hogy a célpont halvány külső részei megmaradtak-e", "%1. %2% of the light around the target is kept, but most of what is gone was probably the strong gradient itself. Check that the faint outer parts of the target survive", answer.miert, percent( k ) );
   return answer;
}

// A mérések a konzolra és a választások listájába.
function hkPointFigures( images, variants )
{
   if ( !hkPointsFit( images[0] ) )
      return null;
   let result = hkPointResults( images, variants ), q = result.q, kept = result.kept, names = variants.map( ( v, k ) => ( k + 1 ) + ". " + v.nev ), a = Math.max( ...names.map( t => t.length ) );
   let check = hkPoints.proba.length >= HK.hatterpont.legalabb, color = images[0].numberOfChannels >= 3;
   let used = hkPoints.pont.length, checked = hkPoints.proba.length;
   return () => [ String( check ? L( "A háttér ingadozása %1 ellenőrző ponton (a DBE %2 másik pontot használ):", "Variation of the background at %1 check points (DBE uses %2 other points):", checked, used )
                          : L( "A háttér ingadozása a %1 mintapontban (ellenőrző pont nincs elég):", "Variation of the background at the %1 sample points (too few check points):", used ) ) ]
      .concat( kept ? [ String( L( "(halvány fény: ennyi marad meg belőle a célpont körül)", "(faint light: how much of it is kept around the target)" ) ) ] : [] )
      .concat( names.map( ( t, k ) => t.padEnd( a + 2 ) + ( 100*q[k].feny ).toFixed( 1 ).padStart( 6 ) + ( color ? "   " + L( "szín: %1", "color: %1", ( 100*q[k].szin ).toFixed( 1 ) ) : "" ) +
                         ( kept ? "   " + L( "halvány fény: %1%", "faint light: %1%", Math.round( 100*kept[k] ) ) : "" ) ) );
}

// Több táblázat egymás után. A táblázat függvény, mert a nyelv váltásakor újra kell írni.
function hkJoinFigures( ...list )
{
   list = list.filter( f => f );
   return list.length ? () => [].concat( ...list.map( f => f() ) ) : null;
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
   let none = [ 0, 0.5, 1, 0, 1 ];
   P.H = s.c0.length == 1   // árnyék, középtónus, csúcsfény, tartomány (R, G, B, RGB/K)
      ? [ none, none, none, [ s.c0[0], s.m, 1, 0, 1 ] ]
      : [ [ s.c0[0], s.m, 1, 0, 1 ], [ s.c0[1], s.m, 1, 0, 1 ], [ s.c0[2], s.m, 1, 0, 1 ], none ];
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

// Mennyire különbözik a négy sarok? Ha a köd kitölti a képet, a lejtés elvész benne, a sarkokon viszont még látszik.
function hkCornerSpread( M )
{
   let v = hkCornerLevels( M );
   return Math.max.apply( null, v ) - Math.min.apply( null, v );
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

// A legnagyobb, beégett csillag szélessége képpontban a csúcs ötödénél, vagy 0. A nagy kiterjedésű ködmag nem számít.
function hkWidestStar( image, M )
{
   image = hkReader( image );
   let W = image.width, H = image.height, v = hkLevel( image ), s = 4, B = 64, limit = Math.max( 40, Math.round( 0.015*W ) );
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
      let level = M.med + 0.2*( t.p - M.med ), width = 1.0e9;
      // Négy irányban, és a legkisebb számít, így a tüskék nem zavarnak.
      for ( let [ dx, dy ] of [ [ 1, 0 ], [ 0, 1 ], [ 1, 1 ], [ 1, -1 ] ] )
      {
         let n = 1;
         for ( let side of [ 1, -1 ] )
            for ( let d = 1; d <= limit; ++d, ++n )
            {
               let x = t.x + side*d*dx, y = t.y + side*d*dy;
               if ( x < 0 || y < 0 || x >= W || y >= H || v( x, y ) < level )
                  break;
            }
         width = Math.min( width, n*Math.sqrt( dx*dx + dy*dy ) );
      }
      if ( width < limit )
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
         let f = table( () => [ L( "BF", "TL" ), L( "JF", "TR" ), L( "BA", "BL" ), L( "JA", "BR" ), L( "eltérés", "spread" ) ],
                       [ 0, 1, 2, 3 ].map( k => c.map( v => hundred( v[k] ) ) ).concat( [ c.map( v => hundred( Math.max.apply( null, v ) - Math.min.apply( null, v ) ) ) ] ) );
         return () => [ String( L( "A sarkok fényessége (bal/jobb felső, bal/jobb alsó):", "Brightness of the corners (top left/right, bottom left/right):" ) ) ].concat( f() );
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
         let d = images.map( hkDetail );
         return table( () => [ L( "finom részlet", "fine detail" ) ], [ d.map( v => ( 100*v/Math.max( d[0], 1.0e-9 ) ).toFixed( 0 ) + "%" ) ] );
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
         return table( () => [ L( "színesség", "color" ), L( "zöldes", "green" ), L( "lilás", "purple" ), L( "sarkok eltérése", "corner diff." ) ],
                       [ M.map( m => hundred( hkChroma( m ) ) ), M.map( m => pc( m.green ) ), M.map( m => pc( m.magenta ) ), M.map( m => hundred( hkCornerColor( m ) ) ) ] );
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

// ---------------------------------------------------------------------------
// ÁLLAPOT ÉS MUNKAPÉLDÁNY
//
// Az állapot ablakai (w):
//   H, S, O     csatornák (a nyújtásig lineárisak)      R   külön RGB csillagkép
//   tH, tS, tO  a csatornák csillagai (lineáris)        tR  az RGB csillagkép csillagai
//   L           részletkép    C  színes kép    F  egyesített kép
// Egy állapot ablakai sosem változnak; a lépés másolaton dolgozik.
// ---------------------------------------------------------------------------

class HKWork
{
   constructor( source )
   {
      this.w = Object.assign( {}, source.w );
      this.m = Object.assign( {}, source.m );
      this.own = [];
   }

   edit( name )
   {
      if ( this.own.indexOf( this.w[name] ) < 0 )
      {
         this.w[name] = hkClone( this.w[name], "HK_" + name );
         this.own.push( this.w[name] );
      }
      return this.w[name];
   }

   put( name, win )
   {
      this.w[name] = win;
      this.own.push( win );
   }

   drop( name )
   {
      let win = this.w[name];
      delete this.w[name];
      if ( this.own.indexOf( win ) >= 0 )
      {
         this.own.splice( this.own.indexOf( win ), 1 );
         hkClose( win );
      }
   }

   discard()
   {
      for ( let win of this.own )
         hkClose( win );
      this.own = [];
   }
}

function hkChannels( w )
{
   return [ "H", "S", "O" ].filter( k => w[k] );
}

// Három mono képből (vagy képletből) egy színes kép.
function hkCombine( id, model, r, g, b )
{
   let img = model.mainView.image;
   let win = new ImageWindow( img.width, img.height, 3, 32, true, true, id );
   hkWindows.push( win );
   try
   {
      let P = new PixelMath;
      P.expression = r;
      P.expression1 = g;
      P.expression2 = b;
      P.useSingleExpression = false;
      P.createNewImage = false;
      P.rescale = false;
      P.truncate = true;
      P.truncateLower = 0;
      P.truncateUpper = 1;
      hkExecute( P, win );
   }
   catch ( e )
   {
      hkClose( win );
      throw e;
   }
   return win;
}

// A színes kép és a részletkép egyesítése. Előbb a színes kép világosságát a
// részletképéhez igazítja, különben a színek kifakulnának vagy bemocskolódnának.
// fast: a részletkép ChannelCombinationnel kerül a L* csatornába; csak előnézethez, ellenőrzés után.
function hkLRGB( C, Lum, id, fast )
{
   let F = hkClone( C, id );
   try
   {
      let target = hkMeasure( Lum.mainView.image ).med, now = hkMeasure( F.mainView.image ).med;
      if ( now > 0.001 && target > 0.001 && Math.abs( now - target ) > 0.005 )
         hkApplyStretch( F, { c0: [ 0, 0, 0 ], m: Math.min( 0.95, Math.max( 0.05, Math.mtf( target, now ) ) ) } );
      if ( fast )
      {
         let Q = new ChannelCombination;
         Q.colorSpace = ChannelCombination.CIELab;
         Q.channels = [ [ true, Lum.mainView.id ], [ false, "" ], [ false, "" ] ];
         hkExecute( Q, F );
         return F;
      }
      let P = new LRGBCombination;
      P.channels = [ // engedélyezve, azonosító, súly
         [ false, "", 1 ],
         [ false, "", 1 ],
         [ false, "", 1 ],
         [ true, Lum.mainView.id, 1 ]
      ];
      P.mL = 0.5;
      P.mc = 0.5;
      P.noiseReduction = false;   // az elmosást a script külön lépésben végzi
      hkExecute( P, F );
      return F;
   }
   catch ( e )
   {
      hkClose( F );
      throw e;
   }
}

// ---------------------------------------------------------------------------
// MEGJELENÍTÉS - mit mutasson egy lépés a változatokról
// ---------------------------------------------------------------------------

function hkBitmapOf( win )
{
   try
   {
      return win.mainView.image.render();
   }
   finally
   {
      hkClose( win );
   }
}

function hkShowH( w, view )
{
   return hkRender( w.H, view.linear, view.stretch.H );
}

function hkShowL( w )
{
   return hkRender( w.L, false );
}

function hkShowF( w )
{
   return hkRender( w.F, false );
}

// Az LRGBCombination néhány gépen a kép méretétől függetlenül több másodpercig fut. Ilyenkor az első
// előnézet mindkét módon elkészül, és ha a kettő egyezik, a többi már a gyorsabb módon készül.
var hkPreviewMode = { fast: null };

function hkSameImage( a, b )
{
   a = hkReader( a );
   b = hkReader( b );
   let W = a.width, H = a.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/20000 ) ) ), d = [];
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
         d.push( Math.max( Math.abs( a.sample( x, y, 0 ) - b.sample( x, y, 0 ) ), Math.abs( a.sample( x, y, 1 ) - b.sample( x, y, 1 ) ), Math.abs( a.sample( x, y, 2 ) - b.sample( x, y, 2 ) ) ) );
   hkSort( d );
   return hkQuantile( d, 0.5 ) < 0.003 && hkQuantile( d, 0.99 ) < 0.015;
}

function hkShowLRGB( w )
{
   if ( hkPreviewMode.fast )
      return hkBitmapOf( hkLRGB( w.C, w.L, "HK_nezet", true ) );
   let start = Date.now(), F = hkLRGB( w.C, w.L, "HK_nezet" );
   if ( hkPreviewMode.fast == null && Date.now() - start > HK.lassuLRGB )
   {
      let G = null;
      try
      {
         G = hkLRGB( w.C, w.L, "HK_proba", true );
         hkPreviewMode.fast = hkSameImage( F.mainView.image, G.mainView.image );
      }
      catch ( e )
      {
         hkPreviewMode.fast = false;
      }
      hkClose( G );
      console.noteln( "<end><cbr>* " + ( hkPreviewMode.fast
         ? L( "Az LRGBCombination ezen a gépen lassú. Az előnézetek innentől ChannelCombinationnel készülnek, az eredményük egyezik. A végleges képet továbbra is az LRGBCombination adja.", "LRGBCombination is slow on this computer. From here on the previews use ChannelCombination, which gives a matching result. The final image still uses LRGBCombination." )
         : L( "Az LRGBCombination ezen a gépen lassú, de a gyorsabb mód más színeket adna, ezért marad.", "LRGBCombination is slow on this computer, but the faster method would give different colors, so it stays." ) ) );
   }
   return hkBitmapOf( F );
}

// A csatornák együtt, színesben: R = SII, G = Ha, B = OIII (hiányzó csatorna helyett a másik).
function hkShowChannels( w, view )
{
   let temp = {};
   try
   {
      for ( let k of hkChannels( w ) )
      {
         temp[k] = hkClone( w[k], "HK_nezet_" + k );
         if ( view.linear )
            hkApplyStretch( temp[k], view.stretch[k] || hkStretchParams( hkMeasure( temp[k].mainView.image ), 0.20 ) );
      }
      let id = k => temp[k].mainView.id;
      let rgb = ( temp.S && temp.O ) ? [ "S", "H", "O" ] : temp.O ? [ "H", "O", "O" ] : [ "H", "S", "S" ];
      return hkBitmapOf( hkCombine( "HK_nezet", temp.H, id( rgb[0] ), id( rgb[1] ), id( rgb[2] ) ) );
   }
   finally
   {
      for ( let k in temp )
         hkClose( temp[k] );
   }
}

// ---------------------------------------------------------------------------
// LÉPÉSEK
//
// variants( state ) -> [ { nev, leiras, run( work, state ) } ]
// show( w, view )   -> bitkép
// suggest( M, state, variants ) -> { index, miert };  M[név] = az ablak mérése
// ---------------------------------------------------------------------------

function hkNoop() {}

// A változatok közül az, amelyik a legtöbbet javít. Csak akkor lép tovább az erősebbre,
// ha az a megadott arányban jobb.
function hkLeast( values, limit )
{
   let best = 0;
   for ( let i = 1; i < values.length; ++i )
      if ( values[i] < limit*values[best] )
         best = i;
   return best;
}

// A mezők világosságából mennyit magyaráz egy ferde sík, és mennyit egy íves (másodfokú) felület?
function hkShape( M )
{
   let N = M.N, mean = M.grid.reduce( ( a, v ) => a + v, 0 )/M.grid.length;
   // Egymásra merőleges alapfüggvények a szabályos rácson.
   let c = ( N - 1 )/2, q = ( N*N - 1 )/12;
   let basis = [ ( x, y ) => x, ( x, y ) => y, ( x, y ) => x*x - q, ( x, y ) => y*y - q, ( x, y ) => x*y ];
   let total = 0, bowl = 0, part = basis.map( ( f, k ) => {
      let a = 0, b = 0;
      M.grid.forEach( ( v, i ) => {
         let t = f( i % N - c, Math.floor( i/N ) - c );
         a += t*( v - mean );
         b += t*t;
      } );
      if ( k == 2 || k == 3 )
         bowl += a/b;   // pozitív: a szélek világosabbak a közepénél
      return a*a/b;
   } );
   for ( let v of M.grid )
      total += ( v - mean )*( v - mean );
   if ( total <= 0 )
      return { plane: 0, curved: 0, bowl: 0, amplitude: 0 };
   let plane = part[0] + part[1], curved = part.reduce( ( a, v ) => a + v, 0 );
   return { plane: plane/total, curved: curved/total, bowl: bowl, amplitude: Math.sqrt( curved/M.grid.length )/M.noise };
}

// Melyik oldalon van több rajzolat? A háttér átmenete sima, a köd nem: ha a világosabb
// oldal jóval tagoltabb, mint a sötétebb, akkor az inkább köd. A mezőket ugyanúgy nyújtja,
// ahogy az előnézet, különben a világos oldal eltérései mindig nagyobbnak látszanának.
function hkBrightSideDetail( M )
{
   let G = Math.sqrt( M.grids[0].length ), c = ( G - 1 )/2, s = hkStretchParams( M, 0.20 );
   let v = M.grids[0].map( x => Math.mtf( s.m, Math.max( 0, ( x - s.c0[0] )/( 1 - s.c0[0] ) ) ) );
   let sx = 0, sy = 0, sxx = 0;
   v.forEach( ( t, i ) => {
      let x = i % G - c, y = Math.floor( i/G ) - c;
      sx += x*t;
      sy += y*t;
      sxx += x*x;
   } );
   let plane = v.map( ( t, i ) => ( sx*( i % G - c ) + sy*( Math.floor( i/G ) - c ) )/sxx );
   let rest = v.map( ( t, i ) => t - plane[i] );
   let detail = rest.map( ( t, i ) => ( i % G < G - 1 ? Math.abs( rest[i + 1] - t ) : 0 ) + ( i + G < rest.length ? Math.abs( rest[i + G] - t ) : 0 ) );
   let sorted = hkSort( plane.slice() ), hi = hkQuantile( sorted, 0.60 ), lo = hkQuantile( sorted, 0.40 );
   let part = f => hkQuantile( hkSort( detail.filter( ( d, i ) => f( plane[i] ) ) ), 0.5 );
   return part( p => p > hi )/Math.max( part( p => p < lo ), 1.0e-9 );
}

// Túljavítás: a kép egy része nullára esett, vagy a legsötétebb mező sokkal jobban elvált a
// háttértől, mint előtte. A szétválást a képek saját szórásához méri.
function hkOverdone( before, after )
{
   let depth = M => ( M.med - Math.min.apply( null, M.grids[0] ) )/Math.max( M.mad, 1.0e-9 );
   return after.zero > before.zero + 0.0005 || depth( after ) > Math.max( 1.5*depth( before ), 1.5 );
}

// Mind a három csatorna külön látszik, mert színes képen nem derül ki, melyik a ferde.
function hkGradientStep( k, nev )
{
   return {
      nev: nev,
      mit: L( "Csak ezen a csatornán veszi ki az átmenetet. Az első változatok a GradientCorrectiont használják. A DBE csak a háttérpontokhoz igazodik, ezért a ködöt jobban kíméli. Azt nézd, hogy a köd nélküli sarkok egyforma sötétek-e, és megmarad-e a halvány köd.", "Removes the gradient on this channel only. The first variants use GradientCorrection. DBE fits only the background points, so it spares the nebula better. Check whether the corners without nebulosity are equally dark and whether the faint nebulosity survives." ),
      ownStretch: true,
      adat: "hatter",
      points: true,
      channel: k,
      measure: [ k ],
      show: w => hkRender( w[k], true ),
      variants: () => [
         hkUnchanged(),
         { optional: true, fok: 1, nev: L( "Csak egyenletes lejtés", "Even slope only" ), leiras: L( "Egyetlen sima átmenetet vesz ki, a ködöt nem követi.", "Removes one smooth slope and does not follow the nebula." ),
           run: work => hkExecute( hkGC( 1 ), work.edit( k ) ) },
         { optional: true, fok: 2, nev: L( "Íves felület", "Curved surface" ), leiras: L( "Íves átmenetet vesz ki, ha a sarkok túl világosak.", "Removes a curved gradient when the corners are too bright." ),
           run: work => hkExecute( hkGC( 2 ), work.edit( k ) ) },
         { optional: true, fok: 3, nev: L( "Teljes", "Full" ), leiras: L( "Foltokat is kiegyenlít, de halvány ködöt is elvihet.", "Also evens out patches, but may remove faint nebulosity." ),
           run: work => hkExecute( hkGC( 0 ), work.edit( k ) ) },
         { optional: true, fok: 4, nev: L( "Teljes, kétszer", "Full, twice" ), leiras: L( "Ha egy menet után is marad átmenet.", "When some gradient remains after one pass." ),
           run: work => {
              hkExecute( hkGC( 0 ), work.edit( k ) );
              hkExecute( hkGC( 0 ), work.edit( k ) );
           } },
         { optional: true, fok: HK.dbe.fok, nev: L( "DBE a pontokkal", "DBE with the points" ), leiras: L( "Csak a háttérpontokhoz igazítja a hátteret.", "Fits the background only to the points." ),
           run: work => hkDBE( work.edit( k ) ) }
      ],
      suggest: ( M, state, variants, results ) => hkAdvise( choose( M, state, variants, results ), results.map( w => w[k].mainView.image ), variants )
   };
   function choose( M, state, variants, results )
   {
         // A kért változat, ha megvan és nem javított túl; különben a teljes modell, végül a változatlan.
         let good = d => {
            let i = variants.findIndex( v => v.fok == d );
            return i > 0 && !hkOverdone( M[k], hkMeasure( results[i][k].mainView.image ) ) ? i : -1;
         };
         let pick = ( d, miert ) => {
            let i = good( d );
            if ( i > 0 )
               return { index: i, miert: d == 1 && glows( i ) ? glowText( miert ) : miert };
            i = good( 4 ) > 0 ? good( 4 ) : good( 3 );   // két menet többet javít, ha nem vág túl sötétre
            if ( i > 0 )
               return { index: i, miert: L( "van átmenet, de az erre való változat egy részt túl sötétre vágott. Ez kíméletesebb, nézd meg, elég-e, és megmaradt-e a halvány köd", "there is a gradient, but the variant meant for it cut one area too dark. This one is gentler; check whether it is enough and whether the faint nebulosity survives" ) };
            return { index: 0, miert: L( "van átmenet, de mindegyik javítás túl sötétre vágott egy részt", "there is a gradient, but every correction cut some area too dark" ) };
         };
         // A lejtés kivétele után is világosabb maradt-e a kép közepe, miközben a teljes modell ezt eltünteti?
         // Ez a színes képen nagy színes foltot adna, de lehet valódi köd is, ezért csak figyelmeztetés.
         let glows = i => {
            let j = good( 4 ) > 0 ? good( 4 ) : good( 3 );
            if ( k == "H" || j <= 0 )
               return false;
            let A = hkMeasure( results[i][k].mainView.image ), a = hkCenterGlow( A ), b = hkCenterGlow( hkMeasure( results[j][k].mainView.image ) );
            return a > 0.5*hkGridSpread( A ) && a > 3*Math.max( 0, b );
         };
         let glowText = miert => miert + L( ". A kép közepe viszont világosabb maradt a szélénél. Ha ott nincs ennyi köd, a „Teljes, kétszer” a jobb, különben a színes képen nagy folt lesz belőle", ". However, the center stayed brighter than the edges. If there is not that much nebulosity, “Full, twice” is better; otherwise it becomes a large color patch in the color image" );
         let corner = ( i, miert ) => ( { index: i, miert: glows( i ) ? glowText( miert ) : miert } );
         let f = hkShape( M[k] );
         // Ha a közepe a világosabb, az inkább a köd, mint a háttér.
         let bowl = f.bowl > 0 && f.curved >= 0.30 && f.plane <= 0.85*f.curved;
         // A lejtés a pixelzajnál jóval kisebb is lehet, a mezők mediánján mégis jól mérhető.
         if ( f.amplitude < 0.2 || !bowl && f.plane < 0.30 )
         {
            let before = hkCornerSpread( M[k] );
            if ( before > HK.sarok )
            {
               let left = d => good( d ) > 0 ? hkCornerSpread( hkMeasure( results[good( d )][k].mainView.image ) ) : 1;
               let d = left( 3 ) < 0.6*left( 1 ) ? 3 : 1;   // a lejtés kíméletesebb, a teljes csak akkor kell, ha sokkal jobb
               if ( left( d ) < 0.6*before )
                  return corner( good( d ), L( "a köd kitölti a képet, de a négy sarok nem egyforma sötét, és ez kiegyenlíti őket. Nézd meg, megmaradt-e a halvány köd", "the nebula fills the frame, but the four corners are not equally dark, and this evens them out. Check whether the faint nebulosity survives" ) );
            }
            return { index: 0, miert: L( "nem látszik sima átmenet, a világosabb részek inkább a ködhöz tartoznak", "there is no visible smooth gradient; the brighter parts rather belong to the nebula" ) };
         }
         if ( hkBrightSideDetail( M[k] ) > 1.45 )
         {
            let i = good( 3 );
            return { index: Math.max( 0, i ), miert: L( "a világosabb oldal jóval tagoltabb, tehát az inkább köd, mint háttér. Az egyenletes lejtés és az íves felület ezt gyengítené", "the brighter side has much more structure, so it is more likely nebula than background. The even slope and the curved surface would weaken it" ) };
         }
         if ( !bowl )
            return pick( 1, L( "az átmenet egyirányúnak látszik. A script a nagy ködöt nem tudja biztosan megkülönböztetni a háttértől, ezért a te szemed dönt", "the gradient looks one-directional. The script cannot reliably tell a large nebula from the background, so trust your eyes" ) );
         return pick( 2, L( "a sarkok világosabbak a kép közepénél. A script a nagy ködöt nem tudja biztosan megkülönböztetni a háttértől, ezért a te szemed dönt", "the corners are brighter than the center. The script cannot reliably tell a large nebula from the background, so trust your eyes" ) );
   }
}

// Telítettség színárnyalatonként: meleg (vöröstől a sárgáig) és kék tartomány.
function hkTone( win, warm, blue )
{
   let P = new ColorSaturation;
   P.HS = [ [ 0, warm ], [ 0.12, warm ], [ 0.20, 0 ], [ 0.45, 0 ], [ 0.55, blue ], [ 0.68, blue ], [ 0.78, 0 ], [ 0.92, 0 ], [ 1, warm ] ];
   hkExecute( P, win );
}

// A kép legsötétebb harmadának átlagos színe (R, G, B).
function hkDarkColor( M )
{
   let sum = M.grids[0].map( ( v, i ) => v + M.grids[1][i] + M.grids[2][i] );
   let limit = hkQuantile( hkSort( sum.slice() ), 0.33 );
   return M.grids.map( g => {
      let d = g.filter( ( v, i ) => sum[i] <= limit );
      return d.reduce( ( a, v ) => a + v, 0 )/d.length;
   } );
}

// Mennyire egyenletes a háttér színe? Csak a részletkép legsötétebb mezőit nézi, mert a
// köd maga is lehet az egyik oldalon más színű. A csatornák különbségének szórása.
function hkColorDrift( C, Lum )
{
   let g = hkMeasure( C.mainView.image ).grids, l = hkMeasure( Lum.mainView.image ).grids[0];
   let limit = hkQuantile( hkSort( l.slice() ), 0.35 ), worst = 0;
   let dark = l.map( ( v, i ) => i ).filter( i => l[i] <= limit );
   for ( let p of [ [ 0, 1 ], [ 0, 2 ], [ 1, 2 ] ] )
   {
      let d = dark.map( i => g[p[0]][i] - g[p[1]][i] );
      let m = d.reduce( ( a, v ) => a + v, 0 )/d.length;
      worst = Math.max( worst, Math.sqrt( d.reduce( ( a, v ) => a + ( v - m )*( v - m ), 0 )/d.length ) );
   }
   return worst;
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

// Lilás képpontok aránya: a zöld a vörösnél és a kéknél is gyengébb. A tiszta kék nem számít.
// A mezők mediánján a kis foltok elvesznek, ezért ez képpontonként, 9 pont átlagából számol.
function hkPurple( image )
{
   image = hkReader( image );
   let W = image.width, H = image.height, d = Math.max( 1, Math.round( W/2000 ) );
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/20000 ) ) ), n = 0, hits = 0;
   for ( let y = d; y < H - d; y += step )
      for ( let x = d; x < W - d; x += step )
      {
         let v = [ 0, 1, 2 ].map( k => {
            let s = 0;
            for ( let j = -d; j <= d; j += d )
               for ( let i = -d; i <= d; i += d )
                  s += image.sample( x + i, y + j, k );
            return s/9;
         } );
         ++n;
         if ( Math.min( v[0], v[2] ) - v[1] > 0.012 )
            ++hits;
      }
   return hits/n;
}

// Mennyire van közel a kiégéshez a köd legfényesebb része? Az erősebb csatorna 99,5%-os szintje.
function hkTopLevel( image )
{
   image = hkReader( image );
   let W = image.width, H = image.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/60000 ) ) ), v = [];
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
         v.push( Math.max( image.sample( x, y, 0 ), image.sample( x, y, 1 ), image.sample( x, y, 2 ) ) );
   return hkQuantile( hkSort( v ), 0.995 );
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

// Mennyivel világosabb a kép közepén a sötétebb mezők szintje, mint a kép szélén?
function hkCenterGlow( M )
{
   let N = M.N, inner = [], edge = [];
   M.grid.forEach( ( v, i ) => {
      let d = Math.min( i % N, N - 1 - i % N, Math.floor( i/N ), N - 1 - Math.floor( i/N ) );
      if ( d == 0 )
         edge.push( v );
      else if ( d >= N/4 )
         inner.push( v );
   } );
   return hkQuantile( hkSort( inner ), 0.25 ) - hkQuantile( hkSort( edge ), 0.5 );
}

// A mezők szórása a szélső értékek nélkül.
function hkGridSpread( M )
{
   let g = hkSort( M.grid.slice() );
   return hkQuantile( g, 0.84 ) - hkQuantile( g, 0.16 );
}

// A kép mekkora részén van a háttérnél érezhetően fényesebb köd?
function hkFilled( M )
{
   if ( hkTarget == "kitolt" )
      return 1;   // ezt te mondtad meg; a mérés a sötét porral teli képnél tévedhet
   let low = hkQuantile( hkSort( M.grid.slice() ), 0.05 );
   return M.grid.filter( v => v > 1.5*low + 0.01 ).length/M.grid.length;
}

// Mennyivel van a másik csatorna háttere a H-alfáé fölött a sötét részeken?
function hkMargin( H, X )
{
   let low = hkQuantile( hkSort( H.grid.slice() ), 0.40 );
   let d = X.grid.map( ( v, i ) => v - H.grid[i] ).filter( ( v, i ) => H.grid[i] <= low );
   return Math.min( 0.20, Math.max( 0, hkQuantile( hkSort( d ), 0.75 ) ) );
}

function hkUnchanged()
{
   return { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop };
}

var hkSteps = [
{
   nev: L( "Szélek levágása", "Crop edges" ),
   mit: L( "Minden csatornáról ugyanannyit vesz le, így egymáson maradnak.", "Removes the same amount from every channel, so they stay aligned." ),
   measure: [],
   show: hkShowChannels,
   variants: () => [ 0, 1, 3, 5 ].map( pc => ( {
      nev: pc == 0 ? L( "Nincs vágás", "No crop" ) : L( "Vágás: %1%", "Crop: %1%", pc ),
      leiras: pc == 0 ? L( "A teljes képmező megmarad.", "Keeps the full field." ) : L( "Minden oldalról %1% lekerül.", "Removes %1% from every side.", pc ),
      run: pc == 0 ? hkNoop : work => {
         let img = work.w.H.mainView.image;
         let w = Math.round( img.width*pc/100 ), h = Math.round( img.height*pc/100 );
         for ( let k of Object.keys( work.w ) )
            hkCrop( work.edit( k ), w, h, w, h );
      }
   } ) ),
   suggest: ( M, state ) => {
      let b = 0;
      for ( let k of hkChannels( state.w ) )
         b = Math.max( b, hkBlackBorder( state.w[k].mainView.image ) );
      if ( b == 0 )
         return { index: 0, miert: L( "nem találtam fekete sávot a széleken. Ha halvány csíkot látsz, válaszd az 1%-ot", "no black border was found. If you see a faint strip at the edge, choose 1%" ) };
      return { index: b <= 1 ? 1 : b <= 3 ? 2 : 3, miert: L( "legalább az egyik csatornán fekete sáv van, körülbelül %1%", "at least one channel has a black border, about %1%", b.toFixed( 1 ) ) };
   }
},
{
   nev: L( "Élesítés", "Sharpening" ),
   adat: "eles",
   mit: L( "BlurXTerminator minden csatornán, ugyanazzal a beállítással. A képen a H-alfa látszik.", "BlurXTerminator on every channel with the same settings. The preview shows H-alpha." ),
   crop: [ "H" ],
   measure: [ "H" ],
   show: hkShowH,
   variants: () => HK.blurx.map( b => ( {
      nev: b.nev,
      leiras: b.correct_only ? L( "A csillagokat javítja. A köd a csillagok leválasztása után külön kap élesítést, így fényes csillagnál nem lesz gyűrű.", "Corrects the stars. The nebula is sharpened separately after star removal, which avoids rings around bright stars." )
                             : L( "Csillag: %1, köd: %2", "Stars: %1, nebula: %2", b.stars.toFixed( 2 ), b.nonstellar.toFixed( 2 ) ),
      run: work => {
         for ( let k of Object.keys( work.w ) )
            hkExecute( hkBlurX( b ), work.edit( k ) );
         work.m.utolag = b.correct_only;   // a köd élesítése ilyenkor külön lépés
      }
   } ) ),
   suggest: ( M, state ) => {
      let s = hkSNR( M.H );
      if ( hkStarInfo( M.H, state.w.H.mainView.image ).big )
         return { index: 0, miert: hkBigStarReason( M.H ) };
      if ( s < 6 )
         return { index: 0, miert: L( "a H-alfa még zajos, az élesítés a zajból is mintázatot csinálna", "H-alpha is still noisy, and sharpening would turn noise into patterns" ) };
      if ( s < 15 )
         return { index: 1, miert: L( "ennyi jelhez a mérsékelt illik", "the moderate one suits this amount of signal" ) };
      return { index: 2, miert: L( "a H-alfa adja a kép részletét, és ennyi jel az erőset is elbírja. Ha a szálak műviesnek látszanak, válaszd a mérsékeltet", "H-alpha provides the detail of the image, and the signal is good enough for the strong one. If the filaments look artificial, choose the moderate one" ) };
   }
},
{
   nev: L( "Csillagok leválasztása", "Star removal" ),
   mit: L( "StarXTerminator minden csatornán. A csillagok a legvégén kerülnek vissza, így az elmosás nem csinál körülöttük színes udvart.", "StarXTerminator on every channel. The stars return at the very end, so blurring cannot create colored halos around them." ),
   measure: [],
   show: hkShowChannels,
   variants: () => [
      { nev: L( "Csillagok nélkül", "Without stars" ), leiras: L( "A csillagok külön képre kerülnek.", "The stars go to a separate image." ),
        run: ( work, state ) => {
           if ( work.w.R && HK.rgbKalibral )
           {
              let before = work.w.R;
              try
              {
                 hkSimpleColor( work.edit( "R" ) );
              }
              catch ( e )
              {
                 console.warningln( "** " + e );
                 work.drop( "R" );
                 work.w.R = before;
              }
           }
           for ( let k of Object.keys( work.w ) )
           {
              let stars = hkClone( work.w[k], "HK_csillag_" + k );
              work.put( "t" + k, stars );
              let win = work.edit( k );
              hkExecute( hkSet( new StarXTerminator, { unscreen: false, overlap: 0.50 } ), win );
              hkPixelMath( stars, stars.mainView.id + " - " + win.mainView.id );
           }
           if ( work.w.R )
           {
              work.m.R = hkStretchParams( hkMeasure( work.w.R.mainView.image ), 0.17 ).m;
              work.drop( "R" );
           }
        } },
      { nev: L( "Csillagokkal együtt", "With stars" ), leiras: L( "Nem választja szét a képet. A színek elmosása így a csillagokat is éri.", "Does not split the image. Blurring the colors will then affect the stars too." ), run: hkNoop }
   ],
   suggest: () => ( { index: 0, miert: L( "így a színes rész elmosható, és a csillagok élesek maradnak", "this way the color part can be blurred while the stars stay sharp" ) } )
},
{
   nev: L( "Köd élesítése", "Nebula sharpening" ),
   adat: "reszlet",
   mit: L( "BlurXTerminator a csillagok nélküli csatornákon, kézi PSF-fel. A PSF méretét a script a leválasztott csillagokon méri meg. A képen a H-alfa látszik.", "BlurXTerminator on the starless channels with a manual PSF. The script measures the PSF size on the separated stars. The preview shows H-alpha." ),
   crop: [ "H" ],
   needs: [ "tH" ],
   when: state => !!state.m.utolag,
   measure: [ "H" ],
   show: hkShowH,
   variants: state => {
      let psf = hkStarSize( state.w.tH.mainView.image );
      if ( psf == null )
         console.warningln( "** " + L( "Kevés a mérhető csillag, ezért 4 képpontos PSF-fel számolok.", "Too few measurable stars, so a PSF of 4 pixels is used." ) );
      psf = psf || 4;
      return [ hkUnchanged() ].concat( HK.blurx.filter( b => !b.correct_only ).map( b => ( {
         nev: b.nev,
         leiras: L( "Köd: %1, PSF: %2 képpont", "Nebula: %1, PSF: %2 pixels", b.nonstellar.toFixed( 2 ), psf.toFixed( 1 ) ),
         run: work => {
            for ( let k of hkChannels( work.w ) )
               hkExecute( hkBlurXNebula( b.nonstellar, psf ), work.edit( k ) );
         }
      } ) ) );
   },
   suggest: M => ( hkSNR( M.H ) < 6 )
      ? { index: 0, miert: L( "a H-alfa még zajos, az élesítés a zajból is mintázatot csinálna", "H-alpha is still noisy, and sharpening would turn noise into patterns" ) }
      : { index: 1, miert: L( "a mérsékelt kiemeli a szálakat. Nézd meg a fényes csillagok helyét is, nem maradt-e ott gyűrű", "the moderate one brings out the filaments. Also check that no ring is left where the bright stars were" ) }
},
hkGradientStep( "H", L( "Háttér: H-alfa", "Background: H-alpha" ) ),
hkGradientStep( "S", L( "Háttér: SII", "Background: SII" ) ),
hkGradientStep( "O", L( "Háttér: OIII", "Background: OIII" ) ),
{
   nev: L( "Zajszűrés", "Noise reduction" ),
   adat: "zaj",
   mit: L( "NoiseXTerminator a lineáris csatornákon. A H-alfa keveset kap, hogy a részlet megmaradjon, a SII és az OIII erősebbet, mert ezek csak a színt adják.", "NoiseXTerminator on the linear channels. H-alpha gets little so that detail is kept; SII and OIII get more because they only provide the color." ),
   crop: [ "H", "S", "O" ],
   mixed: true,
   measure: [ "H" ],
   show: hkShowChannels,
   variants: () => [ hkUnchanged() ].concat( HK.noisex.map( ( d, i ) => ( {
      nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: L( "H-alfa: %1, a többi: %2", "H-alpha: %1, others: %2", d.toFixed( 2 ), Math.min( 0.95, d + 0.30 ).toFixed( 2 ) ),
      run: work => {
         for ( let k of hkChannels( work.w ) )
            hkNoiseX( work.edit( k ), k == "H" ? d : Math.min( 0.95, d + 0.30 ) );
      }
   } ) ) ),
   suggest: M => {
      let s = hkSNR( M.H );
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
   mit: L( "Minden csatorna ugyanarra a szintre kerül, így a H-alfa nem nyomja el a másik kettőt.", "Every channel is brought to the same level, so H-alpha does not overpower the other two." ),
   stretches: true,
   required: true,
   measure: [ "H" ],
   show: hkShowChannels,
   variants: () => HK.nyujtas.map( ( t, i ) => ( {
      nev: [ L( "Sötétebb", "Darker" ), L( "Közepes", "Medium" ), L( "Világosabb", "Brighter" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: L( "Háttér: %1, fényes részek: legfeljebb %2", "Background: %1, highlights: up to %2", t[0].toFixed( 2 ), t[1].toFixed( 2 ) ),
      run: ( work, state ) => {
         // A H-alfa a kép mediánját kapja célszintnek, a többi csatorna háttere pedig a
         // H-alfa hátteréhez igazodik. Így a háttér semleges marad akkor is, ha a H-alfa
         // ködje a kép nagy részét kitölti, az OIII-é viszont nem.
         let level = null, top = t[1];
         for ( let k of hkChannels( work.w ) )
         {
            let win = work.edit( k );
            let M = hkMeasure( win.mainView.image );
            // Alig jelet tartalmazó csatornánál a fényes célszint csak a zajt húzná szét.
            let extended = work.w.tH && M.p99 - M.med > 2*( M.med - M.p001 );
            let low = t[0], p;
            if ( level != null )
            {
               low = level;
               let bg = hkBackground( M );
               let c0 = Math.max( 0, Math.min( M.med - 2.8*M.mad, bg - 3*M.noise ) );
               M = Object.assign( {}, M, { med: bg, channels: [ bg ] } );
               p = extended ? hkToneParams( M, [ low, top ] )
                            : hkNeutral( M, c0, Math.mtf( low, Math.max( ( bg - c0 )/( 1 - c0 ), 1.0e-7 ) ) );
            }
            else
               p = extended ? hkToneParams( M, t ) : hkStretchParams( M, low );
            hkApplyStretch( win, p );
            work.m[k] = p.m;
            if ( extended )
            {
               let A = hkMeasure( win.mainView.image );
               if ( A.p99 < top - 0.02 && A.p99 > low + 0.05 )
                  hkCurve( win, [ [ 0, 0 ], [ low, low ], [ A.p99, top ], [ 1, 1 ] ] );
            }
            if ( level == null )
            {
               let A = hkMeasure( win.mainView.image );
               level = Math.max( 0.02, hkBackground( A ) );
               // A többi csatorna ne legyen fényesebb a H-alfánál, különben SHO-ban lila lesz a kép.
               top = Math.min( t[1], Math.max( A.p99, level + 0.12 ) );
            }
         }
      }
   } ) ),
   suggest: M => ( hkSNR( M.H ) < 6 )
      ? { index: 0, miert: L( "halvány a jel, a világosabb nyújtás a zajt is felhozná", "the signal is faint, and a brighter stretch would bring up the noise too" ) }
      : { index: 1, miert: L( "a halvány részek is látszanak, és marad mozgástér a kontrasztnak", "the faint parts are visible and there is room left for contrast" ) }
},
{
   nev: L( "Részletkép", "Detail image" ),
   mit: L( "Ez a mono kép adja a végeredmény világosságát és élességét. A többi csatorna alatta csak a színt adja.", "This mono image provides the brightness and sharpness of the result. The other channels only provide the color beneath it." ),
   required: true,
   measure: [ "H", "S", "O" ],
   show: hkShowL,
   meres: ( variants, results ) => {
      let g = hkDetailGain( results.map( r => r.w.L.mainView.image ) ), names = variants.map( v => v.nev ), pc = v => Math.round( 100*v ) + "%";
      return () => [ String( L( "A tiszta H-alfához képest (több köd: a kép mekkora részén lett világosabb; sötét por: ennyivel világosodott ki):", "Compared with H-alpha alone (more nebula: the part of the image that got brighter; dark dust: how much it was brightened):" ) ) ]
         .concat( hkTable( [ L( "szemcse", "grain" ), L( "több köd", "more nebula" ), L( "sötét por", "dark dust" ) ],
                           names.map( ( n, i ) => [ ( i + 1 ) + ". " + n, pc( g[i].zaj ), pc( g[i].uj ), ( g[i].por < 0 ? "" : "+" ) + pc( g[i].por ) ] ) ) );
   },
   variants: state => {
      let mix = ( work, names ) => {
         let win = hkClone( work.w.H, "HK_reszlet" );
         work.put( "L", win );
         if ( names.length < 2 )
            return;
         // Fokozatos átmenet: kis fölénynél alig számít a másik csatorna, így a zaja nem kerül a képbe.
         let H = hkMeasure( work.w.H.mainView.image );
         let gain = names.slice( 1 ).map( k => {
            let d = "max(0, " + work.w[k].mainView.id + " - " + win.mainView.id + " - " + hkMargin( H, hkMeasure( work.w[k].mainView.image ) ).toFixed( 6 ) + ")";
            return d + "*" + d + "/(" + d + " + " + HK.atmenet.toFixed( 2 ) + ")";
         } ).reduce( ( a, b ) => "max(" + a + ", " + b + ")" );
         hkPixelMath( win, win.mainView.id + " + " + gain );
      };
      let v = [ { nev: L( "Csak H-alfa", "H-alpha only" ), leiras: L( "A legélesebb és legtisztább.", "The sharpest and cleanest." ), run: work => mix( work, [ "H" ] ) } ];
      if ( state.w.O )
         v.push( { nev: L( "H-alfa + OIII", "H-alpha + OIII" ), leiras: L( "Ahol az OIII-köd jóval fényesebb, ott hozzáadja. Több lehet a zaj.", "Adds OIII where its nebulosity is much brighter. May add noise." ), run: work => mix( work, [ "H", "O" ] ) } );
      if ( state.w.S )
         v.push( { nev: state.w.O ? L( "Mindhárom", "All three" ) : L( "H-alfa + SII", "H-alpha + SII" ), leiras: L( "A legtöbb köd, de több zaj is.", "The most nebulosity, but more noise too." ),
                   run: work => mix( work, hkChannels( work.w ) ) } );
      return v;
   },
   suggest: ( M, state, variants, results ) => {
      // A kész változat dönt: az OIII csak akkor kell, ha valóban több ködöt ad, nem lesz tőle szemcsés a kép, és a por is sötét marad.
      if ( state.w.O && results && results.length > 1 && results.every( r => r.L ) )
      {
         let g = hkDetailGain( results.map( r => r.L.mainView.image ) )[1], D = HK.reszletkep, pc = v => Math.round( 100*v );
         if ( g.uj >= D.legalabb && g.zaj <= D.zaj && g.por <= D.porhatar )
            return { index: 1, miert: L( "az OIII a kép kb. %1%-án több ködöt ad, a kép nem lesz szemcsésebb tőle, és a sötét por is sötét marad", "OIII adds nebulosity in about %1% of the image, the image does not get grainier, and the dark dust stays dark", pc( g.uj ) ) };
         if ( g.uj >= D.legalabb )
            return { index: 0, miert: g.zaj > D.zaj
               ? L( "az OIII a kép kb. %1%-án több ködöt adna, de helyenként szemcsésebb lenne tőle a kép (%2%). A színét így is megadja", "OIII would add nebulosity in about %1% of the image, but it would make the image grainier in places (%2%). It still provides its color", pc( g.uj ), pc( g.zaj ) )
               : L( "az OIII a kép kb. %1%-án több ködöt adna, de a sötét port is kivilágosítaná (+%2%). A színét így is megadja", "OIII would add nebulosity in about %1% of the image, but it would also brighten the dark dust (+%2%). It still provides its color", pc( g.uj ), pc( g.por ) ) };
      }
      else if ( state.w.O )
      {
         // Azoknak a mezőknek az aránya, ahol az OIII a H-alfánál jóval fényesebb.
         // A H-alfában sötét mezők nem számítanak, mert ott az OIII többnyire csak háttér.
         let margin = hkMargin( M.H, M.O ), low = hkQuantile( hkSort( M.H.grid.slice() ), 0.40 );
         let n = M.H.grid.filter( ( h, i ) => h > low && M.O.grid[i] - margin - h > 0.08 ).length/M.H.grid.length;
         if ( n > 0.06 )
         {
            if ( M.O.noise < 1.5*M.H.noise )
               return { index: 1, miert: L( "a kép kb. %1%-án az OIII jóval fényesebb a H-alfánál, és elég tiszta is, így a csak OIII-ban látszó részek is rajzolatot kapnak. Nagyíts rá, nem lett-e szemcsés a köd", "in about %1% of the image OIII is much brighter than H-alpha, and it is clean enough, so parts visible only in OIII get detail too. Zoom in to check that the nebula did not turn grainy", ( 100*n ).toFixed( 0 ) ) };
            return { index: 0, miert: L( "az OIII helyenként fényesebb, de zajosabb is, és ez a részletképen meglátszana. A színét így is megadja", "OIII is brighter in places, but it is noisier too, and that would show in the detail image. It still provides its color" ) };
         }
      }
      return { index: 0, miert: L( "ez a legtisztább, és nincs olyan nagyobb rész, ahol a másik csatorna jóval fényesebb lenne. A színüket így is megadják", "it is the cleanest, and there is no larger area where another channel is much brighter. They still provide their color" ) };
   }
},
{
   nev: L( "Fényes részek visszahúzása", "Highlight compression" ),
   adat: "szint",
   mit: L( "A részletképen. A görbe egyenletesen sötétíti a legfényesebb részt; a HDRMultiscaleTransform helyi részletet is kiemel, de a nagyon fényes magot eltorzíthatja.", "On the detail image. The curve darkens the brightest part evenly; HDRMultiscaleTransform also brings out local detail, but can distort a very bright core." ),
   measure: [ "L" ],
   show: hkShowL,
   variants: () => [ hkUnchanged() ].concat(
      HK.csucs.map( ( k, i ) => ( {
         nev: i == 0 ? L( "Görbe, enyhe", "Curve, mild" ) : L( "Görbe, erős", "Curve, strong" ),
         leiras: L( "CurvesTransformation", "CurvesTransformation" ),
         run: work => hkCurve( work.edit( "L" ), k )
      } ) ),
      HK.hdr.map( ( n, i ) => ( {
         nev: i == 0 ? L( "HDR, közepes", "HDR, medium" ) : L( "HDR, erős", "HDR, strong" ),
         leiras: L( "%1 réteg", "%1 layers", n ),
         run: work => {
            let P = new HDRMultiscaleTransform;
            P.numberOfLayers = n;
            P.numberOfIterations = 1;
            P.medianTransform = true;
            P.luminanceMask = true;
            hkExecute( P, work.edit( "L" ) );
         }
      } ) ) ),
   suggest: M => hkTarget == "halmaz"
      ? { index: 2, miert: L( "a halmaz magjára a végén még rákerülnek a csillagok, ezért kell fölötte a hely. A HDR a magot foltosra szedné szét", "the stars are still to be added on top of the cluster core, so it needs headroom. HDR would break the core up into patches" ) }
      : ( M.L.p995 > 0.90 )
      ? { index: 2, miert: L( "a mag majdnem beég. A görbe visszahozza, és nem csinál benne sötét foltot, mint a HDR", "the core is almost burnt out. The curve recovers it without creating dark patches the way HDR does" ) }
      : { index: 3, miert: L( "részletesebb lesz a köd legfényesebb része, és a kép nem lesz lapos", "the brightest part of the nebula gains detail and the image does not look flat" ) }
},
{
   nev: L( "Helyi kontraszt", "Local contrast" ),
   adat: "szint",
   mit: L( "LocalHistogramEqualization a részletképen: kiemeli a szálakat és a sötét porsávokat.", "LocalHistogramEqualization on the detail image: brings out filaments and dark dust lanes." ),
   measure: [ "L" ],
   show: hkShowL,
   variants: () => [ hkUnchanged() ].concat(
      HK.lhe.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: L( "Mérték: %1", "Amount: %1", a.toFixed( 2 ) ),
         run: work => {
            let P = new LocalHistogramEqualization;
            P.radius = 110;
            P.slopeLimit = 1.5;
            P.amount = a;
            hkExecute( P, work.edit( "L" ) );
         }
      } ) ) ),
   suggest: () => hkTarget == "halmaz"
      ? { index: 0, miert: L( "csillaghalmaznál nincs köd, amelynek a szálait ki kellene emelni, és a magból sötét foltok lennének", "a star cluster has no nebula filaments to bring out, and the core would get dark patches" ) }
      : ( { index: 1, miert: L( "jobban látszanak a szálak, és a kép természetes marad", "the filaments show better and the image stays natural" ) } )
},
{
   nev: L( "Végső kontraszt", "Final contrast" ),
   adat: "szint",
   mit: L( "Finom S-görbe a részletképen: sötétebb háttér, fényesebb köd.", "Gentle S-curve on the detail image: darker background, brighter nebula." ),
   measure: [ "L" ],
   show: hkShowL,
   variants: () => [ hkUnchanged() ].concat(
      [ [ 0.90, 0.05 ], [ 0.78, 0.10 ] ].map( ( k, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: i == 0 ? L( "Kicsit mélyebb háttér.", "Slightly darker background." ) : L( "Határozottan mélyebb háttér.", "Clearly darker background." ),
         run: ( work, state ) => {
            let m = Math.min( 0.35, Math.max( 0.02, hkMeasure( state.w.L.mainView.image ).med ) );
            hkCurve( work.edit( "L" ), [ [ 0, 0 ], [ m, m*k[0] ], [ 0.60, 0.60 + k[1] ], [ 1, 1 ] ] );
         }
      } ) ) ),
   suggest: ( M, state, variants, results ) => ( M.L.med < 0.07 )
      ? { index: 0, miert: L( "a háttér már most is nagyon sötét", "the background is already very dark" ) }
      : ( hkDarkPart( results[2].L.mainView.image ) < HK.sotetresz )
      ? { index: 2, miert: L( "az erősebbnél is alig lesz fekete rész, a köd viszont jobban kiemelkedik", "even the stronger one leaves hardly any black areas, and the nebula stands out more" ) }
      : { index: 1, miert: L( "kicsit mélyebb lesz a háttér, és jobban kiemelkedik a köd", "the background gets slightly darker and the nebula stands out more" ) }
},
{
   nev: L( "Porfelhők", "Dust clouds" ),
   adat: "vilagositas",
   mit: L( "CurvesTransformation a részletképen: világosítja a legsötétebb részeket, hogy a porfelhőkben látszódjon a rajzolat és a barna szín. A fényes ködhöz nem nyúl.", "CurvesTransformation on the detail image: brightens the darkest areas so that the dust clouds show structure and their brown color. Does not touch the bright nebula." ),
   measure: [ "L" ],
   show: hkShowL,
   variants: () => [ hkUnchanged() ].concat(
      HK.porfeny.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: i == 0 ? L( "Kicsit világosabb por.", "Slightly brighter dust." ) : L( "Határozottan világosabb por, kisebb kontraszt.", "Clearly brighter dust, less contrast." ),
         run: ( work, state ) => {
            // A legsötétebb részeket a kép középértéke felé emeli, a képhez igazodva.
            let M = hkMeasure( state.w.L.mainView.image );
            let m = Math.min( 0.30, Math.max( 0.04, M.med ) ), b = Math.min( 0.6*m, Math.max( 0.01, M.p05 ) );
            hkCurve( work.edit( "L" ), [ [ 0, 0.35*a*( m - b ) ], [ b, b + 0.8*a*( m - b ) ], [ m, m + 0.2*a*( m - b ) ], [ 0.45, 0.45 ], [ 0.70, 0.70 ], [ 1, 1 ] ] );
         }
      } ) ) ),
   suggest: ( M, state ) => ( hkDarkPart( state.w.L.mainView.image ) < HK.sotetresz )
      ? { index: 0, miert: L( "alig van majdnem fekete rész, a világosítás csak a kontrasztból venne el", "hardly any area is almost black, and brightening would only reduce the contrast" ) }
      : ( M.L.p05 < 0.55*M.L.med )
      ? { index: 1, miert: L( "a legsötétebb részek majdnem feketék, így a porban nem látszana rajzolat", "the darkest areas are almost black, so no structure would show in the dust" ) }
      : { index: 0, miert: L( "a sötét részekben is látszik rajzolat", "structure is already visible in the dark areas" ) }
},
{
   nev: L( "Csatornák összehangolása", "Channel matching" ),
   mit: L( "LinearFit a csillag nélküli csatornákon, a H-alfához igazítva, közvetlenül a színek összeállítása előtt. A nyújtás már hasonló szintre hozta a csatornákat, ezért ez csak finomít rajtuk.", "LinearFit on the starless channels, matched to H-alpha, right before the colors are combined. The stretch has already brought the channels to a similar level, so this only fine-tunes them." ),
   measure: [],
   show: hkShowChannels,
   variants: () => [
      hkUnchanged(),
      { optional: true, nev: L( "LinearFit a H-alfához", "LinearFit to H-alpha" ), leiras: L( "Közelebb hozza egymáshoz a csatornákat. Nézd meg a háttér színét is, mert elszíneződhet.", "Brings the channels closer together. Check the background too, as it may pick up a color." ),
        run: work => {
           for ( let k of hkChannels( work.w ).filter( k => k != "H" ) )
           {
              let P = new LinearFit;
              P.referenceViewId = work.w.H.mainView.id;
              hkExecute( P, work.edit( k ) );
           }
        } }
   ],
   suggest: () => ( { index: 0, miert: L( "a nyújtás már összehangolta a csatornákat. Akkor próbáld ki, ha az egyik szín túlságosan uralja a képet", "the stretch has already matched the channels. Try it if one color dominates the image too much" ) } )
},
{
   nev: L( "Paletta", "Palette" ),
   adat: "szin",
   mit: L( "Melyik csatorna melyik színt adja. A képeken már a részletkép is rajta van.", "Which channel provides which color. The previews already include the detail image." ),
   required: true,
   measure: [],
   show: hkShowLRGB,
   mix: true,   // saját keverés gomb
   variants: state => {
      let make = ( nev, leiras, f ) => ( { nev: nev, leiras: leiras, run: work => {
         let id = {};
         for ( let k of hkChannels( work.w ) )
            id[k] = work.w[k].mainView.id;
         let e = f( id );
         work.put( "C", hkCombine( "HK_szin", work.w.H, e[0], e[1], e[2] ) );
         work.m.voroskek = false;
         work.m.voros = e[0] == id.H;   // a H-alfa vörös: a vörös köd itt nem elszíneződés
      } } );
      let mapped = ( a, b, c ) => i => [ i[a], i[b], i[c] ];
      // Dinamikus zöld: ahol a H-alfa és az OIII is erős, H-alfa, máshol OIII.
      let green = i => { let p = "(" + i.O + "*" + i.H + ")^(1 - " + i.O + "*" + i.H + ")"; return "(" + p + ")*" + i.H + " + (1 - " + p + ")*" + i.O; };
      if ( state.w.S && state.w.O )
         return [
            make( "SHO", L( "Hubble-paletta: SII vörös, H-alfa zöld, OIII kék.", "Hubble palette: SII red, H-alpha green, OIII blue." ), mapped( "S", "H", "O" ) ),
            make( "Foraxx", L( "Dinamikus SHO: lazacvörös és türkiz, zöld nélkül.", "Dynamic SHO: salmon red and teal, no green." ), i => {
               let p = i.O + "^(1 - " + i.O + ")";
               return [ "(" + p + ")*" + i.S + " + (1 - " + p + ")*" + i.H, green( i ), i.O ];
            } ),
            make( "HSO", L( "H-alfa vörös, SII zöld, OIII kék.", "H-alpha red, SII green, OIII blue." ), mapped( "H", "S", "O" ) ),
            make( "HOO", L( "H-alfa vörös, OIII zöld és kék. Természetesebb színek, a SII kimarad.", "H-alpha red, OIII green and blue. More natural colors; SII is not used." ), mapped( "H", "O", "O" ) )
         ];
      if ( state.w.O )
         return [
            make( "HOO", L( "H-alfa vörös, OIII zöld és kék.", "H-alpha red, OIII green and blue." ), mapped( "H", "O", "O" ) ),
            make( L( "HOO, dinamikus", "HOO, dynamic" ), L( "Arany árnyalat, ahol mindkettő erős.", "Golden tint where both are strong." ), i => [ i.H, green( i ), i.O ] )
         ];
      // A nyújtás a SII-t a H-alfa szintjére emelte, ettől a köd elszürkülne. Itt a SII csak
      // részben emelkedik ki a háttérből, így a köd vörös, a háttér pedig semleges marad.
      let soft = f => i => {
         let bg = hkBackground( hkMeasure( state.w.H.mainView.image ) );
         let part = ( x, k ) => "max(0, " + bg.toFixed( 6 ) + " + " + k.toFixed( 2 ) + "*(" + x + " - " + bg.toFixed( 6 ) + "))";
         return f( i, part );
      };
      return [
         make( L( "Vörös köd", "Red nebula" ), L( "H-alfa vörös, visszafogott SII zöld és kék.", "H-alpha red, reduced SII green and blue." ),
               soft( ( i, part ) => [ i.H, part( i.S, HK.voros ), part( i.S, HK.voros ) ] ) ),
         make( L( "Meleg vörös köd", "Warm red nebula" ), L( "A zöldben fele H-alfa, fele SII.", "Green is half H-alpha, half SII." ),
               soft( ( i, part ) => [ i.H, part( "(" + i.H + " + " + i.S + ")/2", HK.voros ), part( i.S, 0.75*HK.voros ) ] ) ),
         make( "HSS", L( "H-alfa vörös, SII zöld és kék.", "H-alpha red, SII green and blue." ), mapped( "H", "S", "S" ) ),
         make( "SHH", L( "SII vörös, H-alfa zöld és kék.", "SII red, H-alpha green and blue." ), mapped( "S", "H", "H" ) )
      ];
   },
   suggest: ( M, state ) => ( state.w.S && state.w.O )
      ? { index: 0, miert: L( "ebben válik el legjobban a három csatorna színe; a zöldet egy későbbi lépés fogja vissza. A paletta ízlés dolga, válaszd, ami tetszik", "it separates the colors of the three channels best; a later step reduces the green. The palette is a matter of taste, so choose what you like" ) }
      : !state.w.O
      ? { index: 0, miert: L( "így a köd vörös marad, és ahol erős a SII, ott világosabb lesz. A paletta ízlés dolga, válaszd, ami tetszik", "this keeps the nebula red and makes it lighter where SII is strong. The palette is a matter of taste, so choose what you like" ) }
      : { index: 0, miert: L( "ez a két csatorna megszokott párosítása. A paletta ízlés dolga, válaszd, ami tetszik", "this is the usual pairing of the two channels. The palette is a matter of taste, so choose what you like" ) }
},
{
   nev: L( "Színátmenet kiegyenlítése", "Color gradient removal" ),
   adat: "szin",
   mit: L( "GradientCorrection a színes képen: akkor kell, ha a kép egyik széle más színbe hajlik, mint a másik. A részletképhez nem nyúl, így köd nem vész el, csak a szín változik.", "GradientCorrection on the color image, for when one side of the image drifts to a different color than the other. The detail image is not touched, so no nebulosity is lost; only the color changes." ),
   measure: [],
   show: hkShowLRGB,
   variants: () => [
      hkUnchanged(),
      { optional: true, nev: L( "Csak egyenletes lejtés", "Even slope only" ), leiras: L( "Egyetlen sima átmenetet vesz ki.", "Removes one smooth slope." ), run: work => hkExecute( hkGC( 1 ), work.edit( "C" ) ) },
      { optional: true, nev: L( "Íves felület", "Curved surface" ), leiras: L( "Eltérő színű sarkokhoz.", "For corners with a different color." ), run: work => hkExecute( hkGC( 2 ), work.edit( "C" ) ) },
      { optional: true, nev: L( "Teljes", "Full" ), leiras: L( "A foltos színeltérést is csökkenti.", "Also reduces patchy color differences." ), run: work => hkExecute( hkGC( 0 ), work.edit( "C" ) ) }
   ],
   suggest: ( M, state, variants, results ) => {
      let d = results.map( w => hkColorDrift( w.C, w.L ) );
      if ( d[0] < 0.03 )
         return { index: 0, miert: L( "a háttér színe elég egyenletes", "the color of the background is fairly even" ) };
      let i = hkLeast( d, 0.5 );   // csak nagy javulásnál: a köd színe is lehet oldalanként más
      if ( i == 0 )
      {
         // A sarkok színe is mérce, de csak akkor, ha a javítás nem fakítja ki a képet.
         let m = results.map( w => hkMeasure( w.C.mainView.image ) );
         let corner = m.map( hkCornerColor ), chroma = m.map( hkChroma ), best = 0;
         for ( let k = 1; k < m.length; ++k )
            if ( corner[k] < HK.sarokszin*corner[0] && chroma[k] > 0.93*chroma[0] && d[k] < 1.05*d[0] && ( best == 0 || corner[k] < corner[best] ) )
               best = k;
         if ( best > 0 && corner[0] > 0.03 )
            return { index: best, miert: L( "a négy sarok színe így közelebb kerül egymáshoz, és a köd színei nem fakulnak ki", "this brings the colors of the four corners closer together, and the colors of the nebula do not fade" ) };
         // A sarkok közelednének, de a kép fakulna: ezt ne nevezzük hatástalan javításnak.
         if ( corner.some( ( c, k ) => k > 0 && c < HK.sarokszin*corner[0] && chroma[k] <= 0.93*chroma[0] ) )
            return { index: 0, miert: L( "a javítás egyformábbá tenné a sarkok színét, de közben a köd színei is fakulnának. A színkülönbség lehet a köd saját színe is", "the correction would even out the colors of the corners, but the colors of the nebula would fade too. The difference may be the color of the nebula itself" ) };
         return { index: 0, miert: L( "van színkülönbség a két oldal között, de a javítás sem csökkentette sokkal. Ez lehet a köd saját színe is", "the two sides differ in color, but the correction did not reduce this by much. It may be the color of the nebula itself" ) };
      }
      return { index: i, miert: L( "a háttér színe nem egyenletes, és ez az eltérést %1%-ára csökkenti", "the color of the background is uneven, and this reduces the difference to %1%", ( 100*d[i]/d[0] ).toFixed( 0 ) ) };
   }
},
{
   nev: L( "Zöld elszíneződés", "Green cast" ),
   adat: "szin",
   mit: L( "SCNR a színes képen. Az SHO palettánál ez viszi a zöldet arany felé.", "SCNR on the color image. With the SHO palette this turns green toward gold." ),
   measure: [ "C" ],
   show: hkShowLRGB,
   variants: () => [ hkUnchanged() ].concat(
      HK.zold.map( ( a, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Teljes", "Full" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "Mérték: %1", "Amount: %1", a.toFixed( 2 ) ),
         run: work => hkSCNR( work.edit( "C" ), a )
      } ) ) ),
   suggest: M => ( M.C.green > 0.25 )
      ? { index: 2, miert: L( "a kép nagy része zöldes, de ha az egészet kivesszük, a türkiz és az arany árnyalatok is eltűnnek", "much of the image is greenish, but removing all of it would also remove the teal and gold shades" ) }
      : ( M.C.green > 0.05 )
      ? { index: 2, miert: L( "több helyen is van zöld többlet, de egy kevés maradjon a türkiz és az arany miatt", "there is excess green in several places, but a little should stay for the teal and gold shades" ) }
      : { index: 0, miert: L( "nincs számottevő zöld többlet", "there is no significant excess green" ) }
},
{
   nev: L( "Lila elszíneződés", "Magenta cast" ),
   adat: "szin",
   mit: L( "Invert, SCNR, majd újra Invert a színes képen. Kiveszi a lila udvarokat a fényes csillagok körül, és a rikító kék hátteret sötétkékké szelídíti. SHO palettához való; vörös ködnél hagyd ki.", "Invert, SCNR and Invert again on the color image. Removes purple halos around bright stars and tames a glaring blue background to navy. Meant for the SHO palette; skip it for a red nebula." ),
   measure: [ "C" ],
   show: hkShowLRGB,
   variants: () => [ hkUnchanged() ].concat(
      HK.lila.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Teljes", "Full" ),
         leiras: L( "Mérték: %1", "Amount: %1", a.toFixed( 2 ) ),
         run: work => {
            let win = work.edit( "C" );
            hkExecute( new Invert, win );
            hkSCNR( win, a );
            hkExecute( new Invert, win );
         }
      } ) ) ),
   suggest: ( M, state ) => state.m.voros
      ? { index: 0, miert: L( "ennél a palettánál a köd vörös, ez a lépés narancsra színezné", "with this palette the nebula is red, and this step would turn it orange" ) }
      : ( M.C.magenta > 0.03 )
      ? { index: 2, miert: L( "a kép kb. %1%-a lilás vagy túl kék", "about %1% of the image is purplish or too blue", ( 100*M.C.magenta ).toFixed( 0 ) ) }
      : ( hkPurple( state.w.C.mainView.image ) > HK.lilafolt )
      ? { index: 2, miert: L( "vannak kisebb lilás foltok, nagyítva látszanak. Ha a vöröses felhőket is megtartanád, az enyhe a jó középút", "there are smaller purplish patches; zoom in to see them. To keep the reddish clouds as well, the mild one is a good compromise" ) }
      : { index: 0, miert: L( "nincs számottevő lila", "there is no significant purple" ) }
},
{
   nev: L( "Por és háttér színe", "Dust and background tone" ),
   adat: "szin",
   mit: L( "ColorSaturation színenként: a kék háttér és a barna por külön erősíthető. A sötétkék változat a háttér árnyalatát CurvesTransformationnel is tolja. Ez ízlés dolga.", "ColorSaturation by hue: the blue background and the brown dust can be strengthened separately. The navy variant also shifts the background tone with CurvesTransformation. This is a matter of taste." ),
   measure: [ "C" ],
   show: hkShowLRGB,
   variants: () => [
      hkUnchanged(),
      { nev: L( "Kék háttér", "Blue background" ), leiras: L( "Csak a kék erősödik, a por és az arany marad.", "Strengthens only blue; dust and gold stay." ), run: work => { hkTone( work.edit( "C" ), 0, HK.arnyalat ); work.m.eros = true; } },
      { nev: L( "Barna por, kék háttér", "Brown dust, blue background" ), leiras: L( "A meleg színek is erősödnek, az arany is.", "Warm colors get stronger too, including gold." ), run: work => { hkTone( work.edit( "C" ), 0.6*HK.arnyalat, HK.arnyalat ); work.m.eros = true; } },
      { nev: L( "Sötétkék háttér", "Navy background" ), leiras: L( "Minden sötét rész kékül, a por is.", "All dark areas turn bluer, including dust." ),
        run: work => {
           let win = work.edit( "C" ), d = hkDarkColor( hkMeasure( win.mainView.image ) );
           let curve = ( x, f ) => {
              x = Math.min( 0.22, Math.max( 0.03, x ) );
              return [ [ 0, 0 ], [ x, x*f ], [ 0.45, 0.45 ], [ 0.70, 0.70 ], [ 1, 1 ] ];
           };
           let P = new CurvesTransformation;
           P.R = curve( d[0], 1 - HK.hatterszin[0] );
           P.B = curve( d[2], 1 + HK.hatterszin[1] );
           hkExecute( P, win );
           work.m.kekhatter = true;
        } }
   ],
   suggest: ( M, state ) => state.m.voroskek
      ? { index: 3, miert: L( "a vörös köd mellett így lesz kék a háttér, a köd színe pedig alig változik. Ha semleges hátteret szeretnél, válaszd a változatlant", "this makes the background blue next to the red nebula, while the nebula hardly changes. For a neutral background, choose unchanged" ) }
      : state.m.voros
      ? { index: 0, miert: L( "vörös ködhöz a semleges háttér illik", "a neutral background suits a red nebula" ) }
      : ( { index: 1, miert: L( "így a háttér kékebb lesz, a por pedig megtartja a színét. Ha melegebb port szeretnél, nézd meg a következőt, de figyeld a fényes narancs részeket", "this makes the background bluer while the dust keeps its color. For warmer dust, see the next one, but watch the bright orange areas" ) } )
},
{
   nev: L( "Színek elmosása", "Color blur" ),
   mit: L( "Convolution csak a színes képen. A részletkép éles marad, a színzaj viszont eltűnik.", "Convolution on the color image only. The detail image stays sharp while color noise disappears." ),
   measure: [],
   show: hkShowLRGB,
   variants: () => [ hkUnchanged() ].concat(
      HK.elmosas.map( ( s, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "StdDev: %1", "StdDev: %1", s ),
         run: work => {
            let P = new Convolution;
            P.mode = Convolution.Parametric;
            P.sigma = s;
            P.shape = 2;
            P.aspectRatio = 1;
            P.rotationAngle = 0;
            hkExecute( P, work.edit( "C" ) );
         }
      } ) ) ),
   suggest: ( M, state ) => state.m.voros && !state.m.voroskek
      ? { index: 2, miert: L( "a vörös ködben nincsenek vékony, más színű élek, amiket ez elmosna, a színzajt viszont jobban eltünteti", "a red nebula has no thin edges of a different color that this could wash out, and it removes color noise better" ) }
      : ( { index: 1, miert: L( "ennyi eltünteti a színzajt, és a szín nem folyik át a porsávok szélén. Nagyíts rá egy sötét sávra, ha erősebbet próbálsz", "this removes color noise without color bleeding across the edges of dust lanes. If you try a stronger one, zoom in on a dark lane" ) } )
},
{
   nev: L( "Egyesítés és telítettség", "Combination and saturation" ),
   adat: "szin",
   mit: L( "LRGBCombination: az éles részletkép rákerül az elmosott színes képre luminanciaként.", "LRGBCombination: puts the sharp detail image onto the blurred color image as luminance." ),
   required: true,
   measure: [],
   show: hkShowF,
   variants: () => { let first = null; return [ 0.50 ].concat( HK.szin ).map( ( y, i ) => ( {
      nev: [ L( "Természetes", "Natural" ), L( "Élénkebb", "Vivid" ), L( "Nagyon élénk", "Very vivid" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: i == 0 ? L( "A telítettség marad.", "Keeps the saturation." ) : i == 1 ? L( "Kicsit élénkebb színek.", "Slightly stronger colors." ) : L( "Határozottan élénkebb színek.", "Clearly stronger colors." ),
      run: work => {
         // Az egyesítés mindhárom változatnál ugyanaz, elég egyszer kiszámolni.
         work.put( "F", first ? hkClone( first, "HK_kesz" ) : hkLRGB( work.w.C, work.w.L, "HK_kesz" ) );
         if ( i == 0 )
            first = work.w.F;
         if ( y != 0.50 )
         {
            let P = new CurvesTransformation;
            P.S = [ [ 0, 0 ], [ 0.50, y ], [ 1, 1 ] ];
            hkExecute( P, work.w.F );
         }
      }
   } ) ); },
   suggest: ( M, state, variants, results ) => hkTarget == "halmaz"
      ? { index: 0, miert: L( "csillagok nélkül itt csak a háttér színfoltjai erősödnének. A halmaz csillagainak színét az utolsó lépés emeli ki", "without the stars, only the color blotches of the background would get stronger. The last step brings out the colors of the cluster stars" ) }
      : state.m.voroskek && !state.m.eros
      ? { index: 1, miert: L( "visszahozza a vöröset és a kéket. A legerősebb a kettő közti rózsaszínt is kiemelné", "this brings back the red and the blue. The strongest one would also bring out the pink between them" ) }
      : state.m.voros && !state.m.eros && hkTopLevel( results[2].F.mainView.image ) > 0.96
      ? { index: 1, miert: L( "a legerősebbnél a köd legfényesebb része már a kiégés határán lenne, és ellaposodna a rajzolata", "with the strongest one the brightest part of the nebula would be close to burning out and lose its structure" ) }
      : state.m.voros && !state.m.eros
      ? { index: 2, miert: L( "a vörös köd így is alig ég ki, és a háttér semleges marad. Ha pasztellesebben szereted, válaszd az élénkebbet", "the red nebula hardly burns out even with this one, and the background stays neutral. If you prefer softer colors, choose the vivid one" ) }
      : state.m.eros
      ? { index: 0, miert: L( "a kéket vagy az összes színt egy korábbi lépésben már megerősítettük", "the blue or all colors were already strengthened in an earlier step" ) }
      : ( { index: 1, miert: L( "az egyesítés kicsit kifakítja a színeket, ez visszahozza őket", "the combination washes out the colors a little; this brings them back" ) } )
},
{
   nev: L( "Háttér színe maszkkal", "Background color with a mask" ),
   mit: L( "Egy maszk védi a ködöt vagy a galaxist, és csak a háttér színessége csökken, így eltűnnek a színfoltjai. A maszk a részletképből készül. A csillagokat nem érinti, ha külön képen vannak. Ha a célpont körül valódi, halvány köd vagy por van, válassz enyhébbet.",
           "A mask protects the nebula or galaxy, and only the background loses color, so its color patches disappear. The mask is made from the detail image. Stars are not affected if they are in a separate image. If there is real faint nebulosity or dust around the target, choose a milder one." ),
   needs: [ "F", "L" ],
   measure: [],
   meres: variants => {
      let a = variants.map( v => v.szinek );
      if ( a.some( c => !c ) )
         return null;
      return () => hkTable( [ L( "háttér színfoltjai", "background color patches" ), L( "a célpont színe", "color of the target" ) ],
                            variants.map( ( v, i ) => [ ( i + 1 ) + ". " + v.nev, ( 100*a[i].hatter ).toFixed( 2 ), a[0].targy > 0 ? ( 100*a[i].targy/a[0].targy ).toFixed( 0 ) + "%" : "-" ] ) );
   },
   show: hkShowF,
   variants: () => [ Object.assign( hkUnchanged(), { run: function( work ) { this.szinek = hkMaskedBackground( work, 1 ); } } ) ].concat(
      HK.hattertelites.map( ( y, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "A háttér színének %1%-a marad.", "Keeps %1% of the background color.", ( 100*y ).toFixed( 0 ) ),
         run: function( work ) { this.szinek = hkMaskedBackground( work, y ); }
      } ) ) ),
   suggest: ( M, state, variants ) => state.m.kekhatter
      ? { index: 0, miert: L( "korábban sötétkék hátteret választottál, ez pedig kiszürkítené", "you chose a navy background earlier, and this would turn it gray" ) }
      : hkFilled( hkMeasure( state.w.L.mainView.image ) ) > HK.kitolt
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
   mit: L( "NoiseXTerminator a kész, egyesített képen.", "NoiseXTerminator on the finished, combined image." ),
   crop: [ "F" ],
   mixed: true,
   measure: [],
   show: hkShowF,
   variants: () => [ hkUnchanged() ].concat(
      HK.vegsoZaj.map( ( d, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "Mérték: %1", "Amount: %1", d.toFixed( 2 ) ),
         run: work => hkNoiseX( work.edit( "F" ), d )
      } ) ) ),
   suggest: ( M, state, variants, results ) => {
      // Amennyit a legerősebb változat kivenne, annyi a zaj.
      let noise = hkRemoved( results[0].F.mainView.image, results[results.length - 1].F.mainView.image );
      if ( noise > HK.zajhatar )
         return { index: 2, miert: L( "maradt még látható szemcse, az enyhe ezt nem venné ki. Ha a sötét felhők viaszosnak látszanak, válaszd az enyhét", "some grain is still visible, and the mild one would not remove it. If the dark clouds look waxy, choose the mild one" ) };
      return { index: 1, miert: L( "alig maradt zaj, csak egy leheletnyi kell", "little noise is left, only a touch is needed" ) };
   }
},
{
   nev: L( "Csillagok visszatétele", "Star recombination" ),
   adat: "csillag",
   mit: L( "A csillagok élesen, zöld udvar nélkül kerülnek vissza. Ha adtál meg RGB csillagképet, annak a színeivel.", "The stars return sharp and without green halos, in the colors of the RGB star image if you gave one." ),
   needsStars: true,
   measure: [],
   show: hkShowF,
   variants: () => HK.csillag.map( ( k, i ) => ( {
      nev: [ L( "Halvány", "Faint" ), L( "Visszafogott", "Restrained" ), L( "Közepes", "Medium" ), L( "Teltebb", "Fuller" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: [ L( "Kevés csillag, a köd uralja a képet.", "Few stars; the nebula dominates." ),
                L( "A ködé a főszerep.", "The nebula takes the lead." ),
                L( "Kiegyensúlyozott.", "Balanced." ),
                L( "Sok és fényes csillag.", "Many bright stars." ) ][i] || "",
      run: ( work, state ) => hkAddStars( work, state, k, HK.csillagRGB[ Math.min( i, HK.csillagRGB.length - 1 ) ] )
   } ) ),
   suggest: ( M, state ) => state.w.tR && hkFilled( hkMeasure( state.w.F.mainView.image ) ) > HK.kitolt
      ? { index: 1, miert: L( "a köd a kép nagy részét kitölti, sok csillag elnyomná a finom részleteit", "the nebula fills much of the frame, and many stars would overpower its fine detail" ) }
      : state.w.tR
      ? { index: 2, miert: L( "a csillagok megőrzik a színüket, és nem nyomják el a ködöt. Ritka csillagmezőnél a teltebb is jó", "the stars keep their colors and do not overpower the nebula. In sparse star fields, the fuller one is good too" ) }
      : ( { index: 1, miert: L( "a csillagok megmaradnak, de nem nyomják el a ködöt. Sűrű csillagmezőnél próbáld a halványat is", "the stars remain but do not overpower the nebula. In dense star fields, try the faint one too" ) } )
},
{
   nev: L( "Csillagok színe", "Star color" ),
   mit: L( "CurvesTransformation (telítettség) csak a csillagokon, a ködhöz nem nyúl. Nagyíts rá: a kék és az arany csillagokat nézd, és azt, hogy a fényesek körül nincs-e színes udvar.", "CurvesTransformation (saturation) on the stars only; the nebula is not touched. Zoom in and check the blue and golden stars, and whether the bright ones have colored halos." ),
   needs: [ "N", "Z" ],
   measure: [],
   show: hkShowF,
   variants: () => [ hkUnchanged() ].concat( HK.csillagszin.map( ( y, i ) => ( {
      nev: [ L( "Élénkebb", "Vivid" ), L( "Élénk", "More vivid" ), L( "Nagyon élénk", "Very vivid" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: [ L( "Kicsit színesebb csillagok.", "Slightly more colorful stars." ),
                L( "Jól látható kék és arany csillagok.", "Clearly visible blue and golden stars." ),
                L( "A legerősebb színek, udvar is lehet.", "The strongest colors; may show halos." ) ][i] || "",
      run: ( work, state ) => {
         let stars = hkClone( state.w.Z, "HK_csillag_szin" );
         work.put( "Z", stars );
         let P = new CurvesTransformation;
         P.S = [ [ 0, 0 ], [ 0.25, y ], [ 1, 1 ] ];
         hkExecute( P, stars );
         let F = hkClone( state.w.N, "HK_kesz" );
         work.put( "F", F );
         hkPixelMath( F, "1 - (1 - " + F.mainView.id + ")*(1 - " + stars.mainView.id + ")" );
      }
   } ) ) ),
   suggest: ( M, state, variants, results ) => {
      if ( !state.w.tR )
         return { index: 0, miert: L( "nincs RGB csillagkép, így nincs valódi csillagszín, amit erősíteni lehetne", "there is no RGB star image, so there is no real star color to strengthen" ) };
      let i = results.findIndex( w => hkStarSaturation( w.Z.mainView.image ) >= HK.csillagtelites );
      if ( i < 0 )
         i = results.length - 1;
      return i == 0
         ? { index: 0, miert: L( "a csillagok már így is elég színesek", "the stars are colorful enough already" ) }
         : { index: i, miert: L( "a nyújtás kifakította a csillagokat, és ez a leggyengébb változat, amelyik visszahozza a színüket. Ez ízlés dolga", "the stretch washed out the stars, and this is the weakest variant that brings their colors back. This is a matter of taste" ) };
   }
}
];

// A csillagok átlagos színessége: a fényes csillagpontok telítettségének mediánja.
function hkStarSaturation( image )
{
   image = hkReader( image );
   let W = image.width, H = image.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/400000 ) ) ), s = [];
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
      {
         let v = [ 0, 1, 2 ].map( k => image.sample( x, y, k ) ), top = Math.max.apply( null, v );
         if ( top > 0.15 )
            s.push( 1 - Math.min.apply( null, v )/top );
      }
   return s.length < 20 ? 1 : hkQuantile( hkSort( s ), 0.5 );
}

// A háttér szintje: a sötét mezők mediánja, így a nagy kiterjedésű köd nem emeli meg.
function hkBackground( M )
{
   return hkQuantile( hkSort( M.grid.slice() ), 0.10 );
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

// Maszk a részletképből: a köd, a galaxis (és a képen maradt csillag) fehér, a háttér fekete.
function hkObjectMask( Lum )
{
   let K = hkClone( Lum, "HK_maszk" );
   try
   {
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

// Az F kép háttere a maszkon kívül ennyi részére veszíti el a színét; keep = 1: csak mérés.
// A visszaadott érték: { hatter: a háttér színeltérése, targy: a célpont színessége, derenges: a halvány átmenet aránya }.
function hkMaskedBackground( work, keep )
{
   let mask = hkObjectMask( work.w.L ), pale = null;
   try
   {
      if ( keep < 1 )
      {
         pale = hkClone( work.w.F, "HK_halvany" );
         let P = new CurvesTransformation;
         P.S = [ [ 0, 0 ], [ 1, keep ] ];
         hkExecute( P, pale );
         let F = work.edit( "F" ), m = mask.mainView.id + "[0]";
         hkPixelMath( F, F.mainView.id + "*" + m + " + " + pale.mainView.id + "*(1 - " + m + ")" );
      }
      return Object.assign( hkMaskColors( work.w.F.mainView.image, mask.mainView.image ), { derenges: hkMaskFaint( mask.mainView.image ) } );
   }
   finally
   {
      hkClose( pale );
      hkClose( mask );
   }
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

function hkCurve( win, points )
{
   let P = new CurvesTransformation;
   P.K = points;
   hkExecute( P, win );
}

// RGB csillagkép nélkül a csillagok HOO színezést kapnak: ez közel semleges.
function hkAddStars( work, state, k, level )
{
   let temp = [];
   let star = ( name, m ) => {
      let s = hkClone( state.w["t" + name], "HK_csillag_nyujtott" );
      temp.push( s );
      hkApplyStretch( s, { c0: s.mainView.image.numberOfChannels == 1 ? [ 0 ] : [ 0, 0, 0 ], m: m } );
      return s;
   };
   try
   {
      let stars;
      if ( state.w.tR )
      {
         // Az RGB kép saját hátteréhez igazított nyújtás felfújná a csillagokat, ezért itt a
         // csillagok fényessége a mérce: a legfényesebb 0,5% határa kerül a kért szintre.
         let q = hkMeasure( state.w.tR.mainView.image ).p995;
         stars = star( "R", ( q > 1.0e-5 && q < 0.9 ) ? Math.min( 0.95, Math.max( 1.0e-6, Math.mtf( level, q ) ) )
                                                      : hkStarMidtones( state.m.R, k ) );
      }
      else
      {
         // Az OIII csillagai ugyanolyan fényesek lesznek, mint a H-alfáé, így átlagosan fehérek.
         let mH = hkStarMidtones( state.m.H, k ), mO = mH;
         if ( state.w.tO )
         {
            let qH = hkMeasure( state.w.tH.mainView.image ).p995, qO = hkMeasure( state.w.tO.mainView.image ).p995;
            if ( qH > 1.0e-5 && qO > 1.0e-5 && qH < 0.9 && qO < 0.9 )
               mO = Math.min( 0.95, Math.max( 1.0e-6, Math.mtf( Math.mtf( mH, qH ), qO ) ) );
         }
         let h = star( "H", mH ), o = state.w.tO ? star( "O", mO ) : h;
         stars = hkCombine( "HK_csillag_szines", h, h.mainView.id, o.mainView.id, o.mainView.id );
         temp.push( stars );
      }
      hkSCNR( stars, 1.00 );
      work.w.N = state.w.F;   // a csillagok nélküli kép is megmarad
      let F = work.edit( "F" );
      hkPixelMath( F, "1 - (1 - " + F.mainView.id + ")*(1 - " + stars.mainView.id + ")" );
      temp.splice( temp.indexOf( stars ), 1 );
      work.put( "Z", stars );
   }
   finally
   {
      for ( let s of temp )
         hkClose( s );
   }
}


// ---------------------------------------------------------------------------
// SAJÁT KEVERÉS: melyik csatornából hány százalék kerüljön a vörösbe, a zöldbe és a kékbe
// mix = { r: { H, S, O }, g: { ... }, b: { ... } }, százalékban
// ---------------------------------------------------------------------------

function hkMixPresets( state )
{
   let row = ( h, s, o ) => ( { H: h, S: s, O: o } );
   let v = Math.round( 100*HK.voros );
   if ( state.w.S && state.w.O )
      return [ { nev: "SHO", mix: { r: row( 0, 100, 0 ), g: row( 100, 0, 0 ), b: row( 0, 0, 100 ) } },
               { nev: "HSO", mix: { r: row( 100, 0, 0 ), g: row( 0, 100, 0 ), b: row( 0, 0, 100 ) } },
               { nev: "HOO", mix: { r: row( 100, 0, 0 ), g: row( 0, 0, 100 ), b: row( 0, 0, 100 ) } } ];
   if ( state.w.O )
      return [ { nev: "HOO", mix: { r: row( 100, 0, 0 ), g: row( 0, 0, 100 ), b: row( 0, 0, 100 ) } } ];
   return [ { nev: L( "Vörös köd", "Red nebula" ), mix: { r: row( 100, 0, 0 ), g: row( 0, v, 0 ), b: row( 0, v, 0 ) } },
            { nev: L( "Meleg vörös köd", "Warm red nebula" ), mix: { r: row( 100, 0, 0 ), g: row( Math.round( v/2 ), Math.round( v/2 ), 0 ), b: row( 0, Math.round( 0.75*v ), 0 ) } },
            { nev: "HSS", mix: { r: row( 100, 0, 0 ), g: row( 0, 100, 0 ), b: row( 0, 100, 0 ) } },
            { nev: "SHH", mix: { r: row( 0, 100, 0 ), g: row( 100, 0, 0 ), b: row( 100, 0, 0 ) } } ];
}

function hkMixText( mix, channels )
{
   let name = { H: "Ha", S: "SII", O: "OIII" };
   return [ [ "R", "r" ], [ "G", "g" ], [ "B", "b" ] ].map( ( [ t, c ] ) => {
      let part = channels.filter( k => mix[c][k] > 0 ).map( k => mix[c][k] + "% " + name[k] );
      return t + ": " + ( part.length ? part.join( " + " ) : "0" );
   } ).join( ", " );
}

// A százalék csak a háttér fölötti jelre vonatkozik, így a háttér bármilyen keverésnél semleges marad.
function hkMixVariant( mix, channels )
{
   let text = hkMixText( mix, channels );
   return {
      nev: L( "Saját keverés", "Custom mix" ),
      leiras: text,
      naplo: text,
      run: work => {
         let bg = hkBackground( hkMeasure( work.w.H.mainView.image ) );
         let row = c => {
            let part = channels.filter( k => mix[c][k] > 0 ).map( k => {
               let own = k == "H" ? bg : hkBackground( hkMeasure( work.w[k].mainView.image ) );
               return ( mix[c][k]/100 ).toFixed( 2 ) + "*(" + work.w[k].mainView.id + " - " + own.toFixed( 6 ) + ")";
            } );
            return "min(1, max(0, " + [ bg.toFixed( 6 ) ].concat( part ).join( " + " ) + "))";
         };
         work.put( "C", hkCombine( "HK_szin", work.w.H, row( "r" ), row( "g" ), row( "b" ) ) );
         // Vörös köd: a vöröset a H-alfa adja, a másik kettőben pedig jóval gyengébb a H-alfa.
         work.m.voros = mix.r.H >= 60 && [ mix.g.H, mix.b.H, mix.r.O, work.w.O ? mix.r.S : 0 ].every( q => q <= 0.6*mix.r.H );
         // Vörös köd kék OIII-mal: ide kék háttér való, és a legerősebb telítés a kettő közti rózsaszínt emelné ki.
         work.m.voroskek = work.m.voros && !!work.w.O && mix.b.O > 1.2*mix.g.O;
      }
   };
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

// degree: 0 = teljes modell, 1 = ferde sík, 2 = íves felület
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
      add( L( "Lépés kihagyása", "Skip this step" ), "skip", !info.step.required );
      let help = new PushButton( this );
      show( () => help.text = String( L( "Súgó", "Help" ) ) );
      help.toolTip = HK_LINK;
      help.onClick = () => hkHelp();
      buttons.add( help );
      if ( info.step.crop )
         add( L( "Másik részlet", "Another area" ), "area", true );
      if ( info.step.points )
         add( L( "Pontok módosítása", "Edit the points" ), "area", true );
      if ( info.step.mix )
         add( L( "Saját keverés...", "Custom mix..." ), "mix", true );
      buttons.addStretch();
      // A csillagok színénél a kép a csillag nélküliből készül újra, ott a módosítás elveszne.
      add( L( "Megállás, később folytatom", "Pause, continue later" ), "pause", ( info.step.needs || [] ).indexOf( "N" ) < 0 );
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

var HK_PAUSE_KEY = "GuidedMultichannelProcessing/paused";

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

// Mit kell elmenteni, és hogyan áll belőle vissza az állapot?
function hkSourceMap( src )
{
   return src;
}

function hkFolderSource( src )
{
   return src.H || src.F;
}

function hkStateWindows( state )
{
   return state.w;
}

function hkStateData( state )
{
   return { m: state.m, celpont: hkTarget, pontok: hkPoints };
}

function hkStateFrom( w, data )
{
   hkTarget = data.celpont || "auto";
   hkPoints = data.pontok || null;
   return { w: w, m: data.m };
}

function hkSourceFrom( sources, solved )
{
   return sources;
}

function hkMainKey( w )
{
   return [ "F", "L", "H" ].find( k => w[k] );
}

// A megnyitott munkakép nevének vége.
function hkRole( key )
{
   let names = { H: L( "_Ha", "_Ha" ), S: L( "_SII", "_SII" ), O: L( "_OIII", "_OIII" ), R: L( "_RGB", "_RGB" ), C: L( "_szin", "_color" ), L: L( "_reszletkep", "_detail" ),
                 F: L( "_egyesitett", "_combined" ), N: L( "_csillagtalan", "_starless" ), Z: L( "_nyujtott_csillagok", "_stretched_stars" ),
                 tH: L( "_csillagok_Ha", "_stars_Ha" ), tS: L( "_csillagok_SII", "_stars_SII" ), tO: L( "_csillagok_OIII", "_stars_OIII" ), tR: L( "_csillagok_RGB", "_stars_RGB" ) };
   return names[key] || "_" + key;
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
        !hkAsk( L( "<p>A megállásokhoz %1 ideiglenes fájl készült. Töröljem őket?</p><p>A megnyitott félbehagyott képek ablaka is bezárul. A kész képek, a választásaid listája és az eredeti képek megmaradnak.</p>",
                   "<p>%1 temporary files were saved when you paused. Delete them?</p><p>The windows of the paused images will be closed too. The finished images, the list of your choices and the original images are kept.</p>", files.length ) ) )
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
                                   jegyzet: hkFreeze( e.jegyzet ), kezi: !!e.kezi, sorszam: e.sorszam || 0, keveres: e.keveres || null, meres: e.meres ? hkInBoth( e.meres ) : null } ) )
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
   state.log = data.log.map( hkThaw ).concat( [ note ] );
   state.rec = data.rec.map( e => ( { nev: hkThaw( e.nev ), v: hkThaw( e.v ), leiras: hkThaw( e.leiras ), javaslat: hkThaw( e.javaslat ),
                                      jegyzet: hkThaw( e.jegyzet ), kezi: e.kezi, sorszam: e.sorszam, keveres: e.keveres, meres: e.meres ? lines( e.meres ) : null } ) ).concat( [ { jegyzet: note, kezi: changed.length > 0 } ] );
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
      let last = items[items.length - 1];
      if ( !c && last && /^(Saját keverés|Custom mix)$/.test( last.nev ) && hkParseMix( l ) )
         last.nev += " (" + l.trim() + ")";   // a régi listában a keverés a következő sorban van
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

// Saját keverés a listából: "R: 90% Ha + 10% SII, G: ..., B: ...". null, ha a szöveg nem ilyen.
function hkParseMix( text )
{
   let m = /R: (.*?), G: (.*?), B: ([^)]*)/.exec( text );
   if ( !m )
      return null;
   let names = { Ha: "H", SII: "S", OIII: "O" }, mix = {};
   [ "r", "g", "b" ].forEach( ( c, i ) => {
      mix[c] = { H: 0, S: 0, O: 0 };
      let part = /(\d+)\s*%\s*(Ha|SII|OIII)/g, p;
      while ( ( p = part.exec( m[i + 1] ) ) != null )
         mix[c][names[p[2]]] = Math.min( 200, parseInt( p[1] ) );
   } );
   return mix;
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
         if ( hkPoints && hkPoints.pont.length && hkSteps.some( q => q.points && q.nev.hu == e.nev.hu ) )
            points = L( "Háttérpontok: %1", "Background points: %1", hkPoints.pont.map( p => p.x.toFixed( 4 ) + "/" + p.y.toFixed( 4 ) ).concat( hkPoints.proba.map( p => p.x.toFixed( 4 ) + "/" + p.y.toFixed( 4 ) + "*" ) ).join( " " ) );
         t.push( "  " + n + " = " + ( e.v == null ? "0" : e.sorszam ? e.sorszam : "-" ) + "   " + e.nev + ": " + ( e.v == null ? L( "kihagyva", "skipped" ) : e.v ) + ( e.keveres ? " (" + e.keveres + ")" : "" ) + ( e.sorszam ? "  [" + e.sorszam + "]" : "" ) );
      }
   t.push( "", L( "Célpont: %1", "Target: %1", hkTargetName( hkTarget ) ) );
   if ( points )
      t.push( points );
   return t;
}

// Az induló ablak: új kidolgozás, vagy egy korábbi txt választásainak a betöltése.
class HKStartDialog extends Dialog
{
   constructor( src )
   {
      super();
      this.recipe = null;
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
      let foreign = r && r.mas ? L( "<p><b>Figyelem:</b> ez a lista a %1 scripttel készült.</p>", "<p><b>Warning:</b> this list was made with %1.</p>", r.mas ) : "";
      this.info.text = foreign + "<p>" + info + "</p>";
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
      if ( step.points )
         hkEnsurePoints( state );
      let variants = step.variants( state );
      let k = hkRecipeVariant( item, variants );
      let mix = step.mix && k < 0 ? hkParseMix( item.nev ) : null, channels = mix ? hkChannels( state.w ) : [];
      if ( mix )
      {
         if ( [ "H", "S", "O" ].some( q => channels.indexOf( q ) < 0 && mix.r[q] + mix.g[q] + mix.b[q] > 0 ) )
            throw new Error( L( "a keveréshez hiányzik egy csatorna: %1", "a channel is missing for the mix: %1", item.nev ) );
         k = variants.push( hkMixVariant( mix, channels ) ) - 1;
      }
      if ( k < 0 )
         throw new Error( L( "nincs ilyen változat: %1", "there is no such variant: %1", item.nev || item.szam ) );
      console.writeln( "<end><cbr>  " + variants[k].nev );
      console.flush();
      let start = Date.now(), picked = hkCompute( step, variants[k], state );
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

function hkCompute( step, variant, source )
{
   let work = new HKWork( source );
   try
   {
      variant.run( work, source );
   }
   catch ( e )
   {
      work.discard();
      throw e;
   }
   return work;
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

// A script által ajánlott hely: a kép fényes része, vagy ahol háttér és köd is van (mixed).
function hkAutoArea( state, step )
{
   let img = state.w[step.crop.find( k => state.w[k] )].mainView.image, M = hkMeasure( img );
   return step.mixed ? hkMixedCell( M, HK.probaSzelesseg/img.width, HK.probaMagassag/img.height ) : hkBrightestCell( M );
}

// A kivágat téglalapja képpontokban; c a közepe a kép arányában (0-1), a széleknél beljebb tolva.
function hkAreaRect( img, c )
{
   let w = Math.min( HK.probaSzelesseg, img.width ), h = Math.min( HK.probaMagassag, img.height );
   return { x: Math.round( Math.min( img.width - w,  Math.max( 0, c.x*img.width - w/2 ) ) ),
            y: Math.round( Math.min( img.height - h, Math.max( 0, c.y*img.height - h/2 ) ) ), w: w, h: h };
}

// Azonos kivágat a megadott képekből.
function hkPreviewSource( state, names, area )
{
   let work = new HKWork( { w: {}, m: state.m } );
   try
   {
      for ( let k of names.filter( k => state.w[k] ) )
      {
         let img = state.w[k].mainView.image, r = hkAreaRect( img, area );
         let win = hkClone( state.w[k], "HK_kivagat_" + k );
         work.put( k, win );
         hkCrop( win, r.x, r.y, img.width - r.w - r.x, img.height - r.h - r.y );
      }
   }
   catch ( e )
   {
      work.discard();
      throw e;
   }
   return work;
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
   let step = hkSteps[i], win = state.w[step.crop.find( k => state.w[k] )];
   let auto = hkAutoArea( state, step ), bitmap = hkRender( win, state.linear ), dialog;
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

// Az utolsó saját keverés; a Settings a következő indításra is megőrzi.
var hkLastMix = {};

function hkLoadMix( channels )
{
   let key = channels.join( "" );
   if ( !hkLastMix[key] )
      try
      {
         let v = JSON.parse( String( Settings.read( "GuidedMultichannelProcessing/mix" + key, DataType.String ) ) );
         let good = [ "r", "g", "b" ].every( c => [ "H", "S", "O" ].every( k => v[c][k] >= 0 && v[c][k] <= 200 ) );
         if ( good )
            hkLastMix[key] = v;
      }
      catch ( e )
      {
         // még nincs mentett keverés
      }
   return hkLastMix[key] || null;
}

function hkSaveMix( channels, mix )
{
   let key = channels.join( "" );
   hkLastMix[key] = mix;
   try
   {
      Settings.write( "GuidedMultichannelProcessing/mix" + key, DataType.String, JSON.stringify( mix ) );
   }
   catch ( e )
   {
      console.warningln( "** " + e );
   }
}

class HKMixDialog extends Dialog
{
   // preview( mix ) -> bitkép a kicsinyített képekből
   constructor( channels, presets, start, preview )
   {
      super();
      this.mixDialog = true;
      this.choice = null;
      this.userResizable = true;
      this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + L( "Saját keverés", "Custom mix" );
      let names = { H: L( "H-alfa", "H-alpha" ), S: L( "SII", "SII" ), O: L( "OIII", "OIII" ) };

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.text = String( L( "<p><b>Melyik csatornából hány százalék kerüljön az egyes színekbe?</b><br/>A százalék a háttér fölötti jelre vonatkozik, ezért a háttér semleges marad. A sorok összege lehet 100% fölött is, de akkor a fényes részek kiéghetnek.<br/>A nyújtás már közel azonos szintre hozta a csatornákat, ezért a máshol használt receptek itt mást adnak. Vörös ködhöz a zöldbe és a kékbe 20-50% SII való, H-alfa nélkül.</p>",
                                  "<p><b>What percentage of each channel should go into each color?</b><br/>The percentage applies to the signal above the background, so the background stays neutral. A row may add up to more than 100%, but bright areas may then burn out.<br/>The stretch has already brought the channels to a similar level, so recipes used elsewhere give a different result here. For a red nebula, use 20-50% SII in green and blue, without H-alpha.</p>" ) );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 10;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );

      let label = ( text, row, width ) => {
         let l = new Label( this );
         l.text = String( text );
         l.setFixedWidth( width*this.font.width( "M" ) );
         row.add( l );
         return l;
      };
      let head = new HorizontalSizer;
      head.spacing = 8;
      label( "", head, 8 );
      for ( let k of channels )
         label( names[k], head, 9 );
      label( L( "Összesen", "Total" ), head, 9 );
      head.addStretch();
      this.sizer.add( head );

      this.boxes = { r: {}, g: {}, b: {} };
      this.totals = {};
      let sum = c => {
         let n = channels.reduce( ( a, k ) => a + this.boxes[c][k].value, 0 );
         this.totals[c].text = n + "%" + ( n > 100 ? " !" : "" );
      };
      for ( let [ c, name ] of [ [ "r", L( "Vörös", "Red" ) ], [ "g", L( "Zöld", "Green" ) ], [ "b", L( "Kék", "Blue" ) ] ] )
      {
         let row = new HorizontalSizer;
         row.spacing = 8;
         label( name, row, 8 );
         for ( let k of channels )
         {
            let box = new SpinBox( this );
            box.minValue = 0;
            box.maxValue = 200;
            box.value = start[c][k] || 0;
            box.setFixedWidth( 9*this.font.width( "M" ) );
            box.onValueUpdated = () => sum( c );
            this.boxes[c][k] = box;
            row.add( box );
         }
         this.totals[c] = label( "", row, 9 );
         row.addStretch();
         this.sizer.add( row );
         sum( c );
      }

      let presetRow = new HorizontalSizer;
      presetRow.spacing = 8;
      label( L( "Kiindulás:", "Start from:" ), presetRow, 8 );
      this.presetButtons = presets.map( p => {
         let b = new PushButton( this );
         b.text = String( p.nev );
         b.onClick = () => {
            for ( let c of [ "r", "g", "b" ] )
            {
               for ( let k of channels )
                  this.boxes[c][k].value = p.mix[c][k];
               sum( c );
            }
            this.show_preview();
         };
         presetRow.add( b );
         return b;
      } );
      presetRow.addStretch();
      this.sizer.add( presetRow );

      this.bitmap = null;
      this.show_preview = () => {
         let b = preview( this.mix() );
         if ( !b )
            return;
         let old = this.bitmap;
         this.bitmap = b;
         if ( this.view )
         {
            this.view.dropCache();
            this.view.bitmap = b;
            this.view.update();
         }
         if ( old )
            old.clear();
      };
      this.channels = channels;
      this.show_preview();
      this.view = this.bitmap ? new HKPanel( this, this.bitmap, { zoom: 0, cx: 0.5, cy: 0.5, refresh: () => {} } ) : null;
      if ( this.view )
      {
         this.view.onMouseWheel = () => {};
         this.view.setScaledMinSize( 620, 420 );
         this.sizer.add( this.view, 100 );
      }

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, f, isDefault ) => {
         let b = new PushButton( this );
         b.text = String( text );
         b.defaultButton = !!isDefault;
         b.onClick = f;
         buttons.add( b );
         return b;
      };
      this.previewButton = add( L( "Előnézet frissítése", "Update preview" ), () => this.show_preview() );
      buttons.addStretch();
      this.okButton = add( L( "Ezt a keverést kérem", "Use this mix" ), () => {
         let m = this.mix();
         if ( ![ "r", "g", "b" ].some( c => channels.some( k => m[c][k] > 0 ) ) )
            return hkError( L( "Legalább egy érték legyen nagyobb nullánál.", "At least one value must be greater than zero." ) );
         this.choice = m;
         this.ok();
      }, true );
      add( L( "Mégsem", "Cancel" ), () => this.cancel() );
      this.sizer.add( buttons );
      this.adjustToContents();
   }

   mix()
   {
      let m = {};
      for ( let c of [ "r", "g", "b" ] )
      {
         m[c] = { H: 0, S: 0, O: 0 };
         for ( let k of this.channels )
            m[c][k] = Math.round( this.boxes[c][k].value );
      }
      return m;
   }

   release()
   {
      if ( this.view )
         this.view.dropCache();
      if ( this.bitmap )
         this.bitmap.clear();
      this.bitmap = null;
   }
}

// Bekéri a saját keverést. Az előnézet kicsinyített képeken, de ugyanazokkal a folyamatokkal készül.
function hkAskMix( state )
{
   let channels = hkChannels( state.w ), small = new HKWork( { w: {}, m: state.m } ), dialog = null;
   try
   {
      let factor = Math.max( 1, Math.round( state.w.H.mainView.image.width/900 ) );
      for ( let k of channels.concat( [ "L" ] ) )
      {
         let win = hkClone( state.w[k], "HK_kicsi_" + k );
         small.put( k, win );
         if ( factor > 1 )
         {
            let P = new IntegerResample;
            P.zoomFactor = -factor;
            P.noGUIMessages = true;
            hkExecute( P, win );
         }
      }
      let preview = mix => {
         let work = null;
         try
         {
            work = hkCompute( null, hkMixVariant( mix, channels ), small );
            return hkShowLRGB( work.w );
         }
         catch ( e )
         {
            console.warningln( "** " + L( "Az előnézet nem készült el: %1", "The preview could not be made: %1", e ) );
            return null;
         }
         finally
         {
            if ( work )
               work.discard();
         }
      };
      let presets = hkMixPresets( state );
      dialog = new HKMixDialog( channels, presets, hkLoadMix( channels ) || presets[0].mix, preview );
      dialog.execute();
      if ( dialog.choice )
         hkSaveMix( channels, dialog.choice );
      return dialog.choice;
   }
   finally
   {
      if ( dialog )
         dialog.release();
      small.discard();
   }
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
      this.head.text = String( L( "<p><b>%1/%2. lépés: %3 - hol van valódi háttér?</b><br/>A zöld négyzeteket a script tette oda, ahol szerinte nincs köd. Ezekhez igazodik a DBE, és ezek alapján ajánl a script. Kattints egy négyzetre, ha ködön vagy galaxison van: eltűnik. Kattints üres, sötét helyre, ha oda is kell pont. A sarkokba és a szélek mentén is legyen.%4</p>",
                                  "<p><b>Step %1 of %2: %3 - where is the real background?</b><br/>The script placed the green squares where it sees no nebulosity. DBE relies on them, and so does the recommendation. Click a square to remove it if it is on a nebula or galaxy. Click an empty dark spot to add one. There should be points in the corners and along the edges too.%4</p>",
                                  i + 1, hkSteps.length, hkSteps[i].nev,
                                  hkSteps.filter( s => s.points ).length > 1 ? L( " Ugyanezeket a pontokat használja a többi csatorna is, ezért egyiken se legyen ott köd.", " The other channels use the same points too, so there should be no nebulosity there in any of them." ) : "" ) );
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
   let images = hkPointImages( state ), image = images[0];
   if ( hkPoints && hkPoints.kesz && hkPoints.w == image.width && hkPoints.h == image.height )
   {
      console.writeln( "<end><cbr>  " + L( "Az előző csatornánál elfogadott háttérpontok maradnak. A „Pontok módosítása” gombbal megváltoztathatod őket.", "The background points accepted for the previous channel are kept. You can change them with “Edit the points”." ) );
      return null;
   }
   let find = () => hkFindBackground( images, hkTarget ), auto = find();
   if ( hkRecipe && hkRecipe.pontok )
      hkPoints = Object.assign( { w: image.width, h: image.height }, hkRecipe.pontok );
   if ( !hkPoints || hkPoints.w != image.width || hkPoints.h != image.height )
      hkPoints = auto;
   console.writeln( "<end><cbr>  " + L( "Talált háttérpontok: %1, és %2 az ellenőrzéshez", "Background points found: %1, and %2 for checking", auto.pont.length, auto.proba.length ) );
   let bitmap = hkRender( hkPointWindow( state, hkSteps[i] ), true ), dialog;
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
   // Elfogadott pontoknál a többi csatorna nem kérdez újra.
   hkPoints.kesz = dialog.choice.action == "start";
   return dialog.choice;
}

function hkApplicable( step, state )
{
   return ( !step.needsStars || !!state.w.tH ) && ( !step.channel || !!state.w[step.channel] )
      && ( !step.needs || step.needs.every( k => !!state.w[k] ) )
      && ( !step.when || step.when( state ) );
}

// Egy lépés változatainak mért adatai; null, ha ennél a lépésnél nincs mit mérni.
// Mit ad hozzá a részletkép egy változata a tiszta H-alfához?
// zaj: a szemcse a legjobban elzajosodott tizedben; uj: a kép mekkora részén lett világosabb a köd; por: a legsötétebb részek közül a leginkább kivilágosodottak mennyivel lettek világosabbak.
function hkDetailGain( images )
{
   let X = HK.reszletkep.racs[0], Y = HK.reszletkep.racs[1];
   let grids = images.map( v => {
      let q = hkReader( v ), W = q.width, H = q.height, R = Math.max( 2, Math.floor( 0.4*W/X ) ), step = Math.max( 1, Math.floor( R/10 ) ), g = [];
      for ( let j = 0; j < Y; ++j )
         for ( let i = 0; i < X; ++i )
         {
            let x0 = Math.floor( ( i + 0.5 )*W/X ), y0 = Math.floor( ( j + 0.5 )*H/Y ), values = [], jumps = [];
            for ( let y = Math.max( 0, y0 - R ); y <= Math.min( H - 1, y0 + R ); y += step )
               for ( let x = Math.max( 0, x0 - R ); x < Math.min( W - 1, x0 + R ); x += step )
               {
                  let a = q.sample( x, y, 0 );
                  values.push( a );
                  jumps.push( Math.abs( q.sample( x + 1, y, 0 ) - a ) );
               }
            g.push( { feny: hkQuantile( hkSort( values ), 0.5 ), zaj: jumps.reduce( ( a, b ) => a + b, 0 )/Math.max( jumps.length, 1 ) } );
         }
      return g;
   } );
   let base = grids[0], order = hkSort( base.map( c => c.feny ) ), dark = hkQuantile( order, HK.reszletkep.por );
   return grids.map( g => ( {
      zaj: hkQuantile( hkSort( g.map( ( c, i ) => c.zaj/Math.max( base[i].zaj, 1.0e-6 ) ) ), 0.9 ),
      uj: g.filter( ( c, i ) => base[i].feny > dark && c.feny - base[i].feny > HK.reszletkep.emel ).length/g.length,
      por: hkQuantile( hkSort( g.map( ( c, i ) => base[i].feny <= dark ? c.feny/Math.max( base[i].feny, 1.0e-6 ) - 1 : null ).filter( v => v !== null ) ), 0.85 )
   } ) );
}

function hkStepFigures( step, state, variants, results, M )
{
   if ( step.meres )
      return step.meres( variants, results );
   if ( step.points )
      return hkJoinFigures( hkPointFigures( results.map( r => r.w[step.channel].mainView.image ), variants ), hkStepTables( step, state, variants, results, M ) );
   return hkStepTables( step, state, variants, results, M );
}

function hkStepTables( step, state, variants, results, M )
{
   if ( !step.adat )
      return null;
   let names = variants.map( v => v.nev ), pick = keys => keys.find( k => results.every( r => r.w[k] ) );
   let keys = step.adat == "zaj" ? step.crop.filter( k => state.w[k] )
            : step.adat == "hatter" ? [ step.channel ]
            : step.adat == "szint" || step.adat == "vilagositas" ? [ pick( [ "L", "H" ] ) ]
            : step.adat == "szin" ? [ pick( [ "F", "C" ] ) ]
            : step.adat == "csillag" ? [ "F" ] : [ "H" ];
   let title = { H: L( "H-alfa", "H-alpha" ), S: L( "SII", "SII" ), O: L( "OIII", "OIII" ), C: L( "szín", "color" ) };
   return hkFigures( step.adat, names, keys.map( k => ( { cim: title[k], images: results.map( r => r.w[k].mainView.image ) } ) ),
                     { M: M.H, image: state.w.H ? state.w.H.mainView.image : null, base: state.w.F ? state.w.F.mainView.image : null } );
}

// Az állapot a választás után. suggested: a javasolt változat neve, ha mást választott a felhasználó.
function hkNextState( step, state, picked, variant, index, suggested, figures, loaded )
{
   return { action: "next", state: {
      w: picked.w,
      m: picked.m,
      linear: state.linear && !step.stretches,
      log: state.log.concat( [ suggested == null && !loaded
                               ? L( "%1: %2 (javasolt)", "%1: %2 (recommended)", step.nev, variant.nev )
                               : L( "%1: %2", "%1: %2", step.nev, variant.naplo ? L( "%1 (%2)", "%1 (%2)", variant.nev, variant.naplo ) : variant.nev ) ] ),
      rec: state.rec.concat( [ { nev: step.nev, v: variant.nev, sorszam: index + 1, leiras: variant.leiras, keveres: variant.naplo || null, meres: figures, javaslat: suggested } ] )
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

   let M = {};
   for ( let k of step.measure )
      if ( state.w[k] )
         M[k] = hkMeasure( state.w[k].mainView.image );

   // Közös megjelenítési nyújtás, hogy a változatok összehasonlíthatók legyenek.
   let view = { linear: state.linear && !step.stretches, stretch: {} };
   if ( view.linear && !step.ownStretch )
      for ( let k of hkChannels( state.w ) )
         view.stretch[k] = hkStretchParams( M[k] || hkMeasure( state.w[k].mainView.image ), 0.20 );

   let started = Date.now(), before = Object.assign( {}, hkTime );
   let variants = step.variants( state );
   let source = state, results = [], usable = [], bitmaps = [], choice, picked = null, suggestion, figures = null;
   try
   {
      if ( step.crop )
         source = hkPreviewSource( state, step.crop, area );
      for ( let v of variants )
      {
         console.writeln( "<end><cbr>  " + v.nev );
         console.flush();
         CoreApplication.processEvents();
         let r;
         try
         {
            r = hkCompute( step, v, source );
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
         bitmaps.push( step.show( r.w, view ) );
      }

      variants = usable;
      suggestion = step.suggest( M, state, variants, results.map( r => r.w ) );
      suggestion.index = Math.min( suggestion.index, variants.length - 1 );
      figures = hkPrintFigures( () => hkStepFigures( step, state, variants, results, M ) );

      // Mire ment el az idő? Ebből látszik, ha egy lépés lassú.
      let sec = ms => ( ms/1000 ).toFixed( 1 ), all = Date.now() - started, run = hkTime.run - before.run, meas = hkTime.measure - before.measure, copy = hkTime.copy - before.copy;
      console.noteln( "<end><cbr>* " + L( "Idő: %1 s (folyamatok: %2 s, mérések: %3 s, képmásolás: %5 s, egyéb: %4 s)", "Time: %1 s (processes: %2 s, measurements: %3 s, copying images: %5 s, other: %4 s)",
                                          sec( all ), sec( run ), sec( meas ), sec( Math.max( 0, all - run - meas - copy ) ), sec( copy ) ) );

      let next = null;
      for ( let j = i + 1; j < hkSteps.length && next == null; ++j )
         if ( hkApplicable( hkSteps[j], { w: Object.assign( {}, state.w, results[suggestion.index].w ), m: results[suggestion.index].m } ) )
            next = hkSteps[j].nev;

      let dialog, own = -1;   // own: a saját keverés helye a változatok között
      for ( ;; )
      {
         dialog = new HKDialog( { szam: i + 1, osszes: hkSteps.length, step: step, bitmaps: bitmaps,
                                  variants: variants, suggestion: suggestion, next: next, canBack: canBack } );
         dialog.execute();
         choice = dialog.choice;
         for ( let p of dialog.panels )
            p.dropCache();
         if ( choice.action == "mix" )
         {
            // Csak az új keverés készül el, a többi változat megmarad.
            let mix = hkAskMix( state );
            if ( mix )
            {
               let v = hkMixVariant( mix, hkChannels( state.w ) ), res = null;
               console.writeln( "<end><cbr>  " + v.nev + ": " + v.leiras );
               console.flush();
               CoreApplication.processEvents();
               try
               {
                  res = hkCompute( step, v, source );
                  let bmp = step.show( res.w, view );
                  if ( own < 0 )
                     own = variants.length;
                  else
                  {
                     bitmaps[own].clear();
                     results[own].discard();
                  }
                  variants[own] = v;
                  results[own] = res;
                  bitmaps[own] = bmp;
               }
               catch ( e )
               {
                  if ( res )
                     res.discard();
                  hkError( L( "<p>A keverés nem sikerült:</p><p>%1</p>", "<p>The mix failed:</p><p>%1</p>", e ) );
               }
            }
            continue;
         }
         if ( choice.action != "cancel" || hkConfirmQuit() )
            break;   // különben meggondolta magát: ugyanaz az ablak jön vissza
      }

      if ( choice.action == "pick" )
      {
         if ( step.crop )
         {
            console.writeln( "<end><cbr>  " + L( "A kiválasztott változat a teljes képen: %1", "Applying your choice to the full image: %1", variants[choice.index].nev ) );
            console.flush();
            CoreApplication.processEvents();
            picked = hkCompute( step, variants[choice.index], state );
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
            r.discard();
      if ( source !== state )
         source.discard();
   }

   if ( picked == null )
      return { action: choice.action };

   return hkNextState( step, state, picked, variants[choice.index], choice.index, suggestion.index == choice.index ? null : variants[suggestion.index].nev, figures );
}

function hkShow( win, id )
{
   let i = hkWindows.indexOf( win );
   if ( i < 0 )
      return;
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
   let names = { H: L( "H-alfa", "H-alpha" ), S: "SII", O: "OIII", R: L( "RGB csillagok", "RGB stars" ), F: L( "Csillagok nélküli kép", "Starless image" ), tR: L( "RGB csillagok", "RGB stars" ) };
   let t = [ HK_TITLE + " " + HK_VERSION, HK_LINK, "",
             L( "Dátum: %1", "Date: %1", d.getFullYear() + "-" + two( d.getMonth() + 1 ) + "-" + two( d.getDate() ) + " " + two( d.getHours() ) + ":" + two( d.getMinutes() ) ),
             L( "Kész kép: %1", "Result: %1", result ), "", L( "Felhasznált képek:", "Images used:" ) ];
   for ( let k in src )
      if ( names[k] )
         t.push( "  " + names[k] + ": " + src[k].mainView.id + ( src[k].filePath ? "  (" + String( src[k].filePath ).replace( /^.*[\/\\]/, "" ) + ")" : "" ) );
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

// A H-alfa kép mappájába menti a naplót; ha ott nem lehet, megkérdezi, hová kerüljön. A fájl útvonala, vagy null.
function hkSaveReport( lines, src, baseId )
{
   let two = n => ( n < 10 ? "0" : "" ) + n, d = new Date;
   let name = baseId + "_" + hkShortTitle( HK_TITLE ) + L( "_valasztasok_", "_choices_" ) + d.getFullYear() + two( d.getMonth() + 1 ) + two( d.getDate() ) + "_" + two( d.getHours() ) + two( d.getMinutes() ) + two( d.getSeconds() ) + ".txt";
   let file = ( src.H || src.F ).filePath;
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
// A konzolsorok mutatják, meddig jutott a befejezés.
function hkProgress( text )
{
   console.writeln( "<end><cbr>  " + text );
   console.flush();
   CoreApplication.processEvents();
}

function hkFinish( state, baseId, src )
{
   console.show();
   console.noteln( "<end><cbr><br>* " + L( "Kész. A választásaid:", "Done. Your choices:" ) );
   for ( let line of state.log )
      console.writeln( "  - " + line );

   let w = state.w, main = w.F || w.C || w.L || w.H, extra = "";
   if ( state.linear )
      extra += "<p>" + L( "A képek még lineárisak, ezért sötétnek látszanak. Megnézésükhöz használd az STF automatikus nyújtását.", "The images are still linear, so they look dark. Use the STF auto stretch to view them." ) + "</p>";
   let show = ( k, hu, en ) => {
      if ( w[k] )
         hkShow( w[k], baseId + L( hu, en ) );
   };
   show( "N", "_csillagtalan", "_starless" );
   show( "L", "_reszletkep", "_detail" );
   if ( w.F )
      show( "Z", "_csillagok", "_stars" );
   else
   {
      extra += "<p>" + L( "A csatornákat még nem egyesítettük, ezek külön képeken vannak.", "The channels have not been combined yet; they are in separate images." ) + "</p>";
      show( "C", "_szin", "_color" );
      show( "H", "_Ha", "_Ha" );
      show( "S", "_SII", "_SII" );
      show( "O", "_OIII", "_OIII" );
   }
   if ( w.tH && !w.N )
   {
      extra += "<p>" + L( "A csillagokat még nem tettük vissza, ezek külön képeken vannak.", "The stars have not been put back; they are in separate images." ) + "</p>";
      show( "tH", "_csillagok_Ha", "_stars_Ha" );
      show( "tS", "_csillagok_SII", "_stars_SII" );
      show( "tO", "_csillagok_OIII", "_stars_OIII" );
      show( "tR", "_csillagok_RGB", "_stars_RGB" );
   }
   show( "F", "_kidolgozott", "_processed" );
   main.bringToFront();
   hkProgress( L( "A kész képek megnyitva.", "The finished images are open." ) );
   let report = hkSaveReport( hkReport( state, src, main.mainView.id ), src, baseId );
   if ( report )
      console.noteln( "<end><cbr>* " + L( "A választásaid ide kerültek: %1", "Your choices were saved to: %1", report ) );
   extra += "<p>" + ( report ? L( "A választásaid listája: %1", "List of your choices: %1", report )
                             : L( "A választásaid listája nem került fájlba, de a konzolon olvasható.", "The list of your choices was not saved to a file, but it is on the console." ) ) + "</p>";
   ( new MessageBox( "<p>" + L( "Elkészült: <b>%1</b>", "Finished: <b>%1</b>", main.mainView.id ) + "</p>" + extra +
                     "<p>" + L( "Még nincs elmentve; a File menüben mentheted. Az eredeti képek változatlanok.", "It is not saved yet; save it from the File menu. The original images are unchanged." ) + "</p>",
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
   return hkAsk( L( "Biztosan kilépsz? Az eddigi választásaid elvesznek, az eredeti képek változatlanok maradnak.", "Do you really want to quit? Your choices so far will be lost; the original images stay unchanged." ) );
}

// ---------------------------------------------------------------------------
// KÉPEK KIVÁLASZTÁSA
// ---------------------------------------------------------------------------

// Melyik szűrő képe? Előbb a FILTER fejléc, utána az azonosító alapján.
function hkGuess( win )
{
   let texts = win.keywords.filter( k => String( k.name ).trim().toUpperCase() == "FILTER" ).map( k => String( k.value ) );
   texts.push( win.mainView.id );
   for ( let t of texts )
   {
      let s = "_" + t.replace( /[^A-Za-z0-9]+/g, "_" ) + "_";
      if ( /_(h|ha|h_?alpha|hydrogen(_?alpha)?)\d*(nm)?_/i.test( s ) )
         return "H";
      if ( /_(s|sii|s2|s_ii|sulfur|sulphur)\d*(nm)?_/i.test( s ) )
         return "S";
      if ( /_(o|oiii|oii|o3|o_iii|oxygen)\d*(nm)?_/i.test( s ) )
         return "O";
   }
   return null;
}

class HKSetup extends Dialog
{
   constructor( mono, color )
   {
      super();
      this.choice = null;
      this.labels = [];
      let show = f => {
         this.labels.push( f );
         f();
      };
      show( () => this.windowTitle = HK_TITLE + " " + HK_VERSION );

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      show( () => this.head.text = String( L(
         "<p><b>Melyik kép melyik szűrővel készült?</b></p><p>Lineáris, egymásra regisztrált, azonos méretű mono masterek kellenek. A H-alfa kötelező, mellé a SII és az OIII közül legalább az egyik.</p>",
         "<p><b>Which image was taken with which filter?</b></p><p>Linear, registered mono masters of the same size are needed. H-alpha is required, plus at least one of SII and OIII.</p>" ) ) );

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
         return b;
      } );
      let langRow = new HorizontalSizer;
      langRow.spacing = 4;
      for ( let b of this.langButtons )
         langRow.add( b );
      let langCol = new VerticalSizer;
      langCol.add( langRow );
      langCol.addStretch();
      let top = new HorizontalSizer;
      top.spacing = 8;
      top.add( this.head, 100 );
      top.add( langCol );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 10;
      this.sizer.spacing = 8;
      this.sizer.add( top );

      let guess = {};
      for ( let win of mono )
      {
         let k = hkGuess( win );
         if ( k && !guess[k] )
            guess[k] = win;
      }

      this.combos = {};
      let addRow = ( k, text, list, selected ) => {
         let label = new Label( this );
         label.setFixedWidth( 24*this.font.width( "M" ) );
         show( () => label.text = String( text ) );
         let combo = new ComboBox( this );
         combo.addItem( "-" );
         for ( let win of list )
            combo.addItem( win.mainView.id );
         combo.currentItem = selected ? list.indexOf( selected ) + 1 : 0;
         this.combos[k] = { combo: combo, list: list };
         let row = new HorizontalSizer;
         row.spacing = 8;
         row.add( label );
         row.add( combo, 100 );
         this.sizer.add( row );
      };
      addRow( "H", L( "H-alfa", "H-alpha" ), mono, guess.H );
      addRow( "S", L( "SII", "SII" ), mono, guess.S );
      addRow( "O", L( "OIII", "OIII" ), mono, guess.O );
      addRow( "R", L( "RGB kép a csillagokhoz (nem kötelező)", "RGB image for the stars (optional)" ), color, null );

      this.calibrate = new CheckBox( this );
      show( () => this.calibrate.text = String( L( "Az RGB kép színeit kalibrálja a script (csak akkor kell, ha még nem volt SPCC)", "Let the script calibrate the colors of the RGB image (only if SPCC has not been run)" ) ) );
      this.calibrate.checked = false;
      this.sizer.add( this.calibrate );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let help = new PushButton( this );
      show( () => help.text = String( L( "Súgó", "Help" ) ) );
      help.toolTip = HK_LINK;
      help.onClick = () => hkHelp();
      buttons.add( help );
      buttons.addStretch();
      let add = ( text, f, isDefault ) => {
         let b = new PushButton( this );
         show( () => b.text = String( text ) );
         b.defaultButton = isDefault;
         b.onClick = f;
         buttons.add( b );
      };
      add( L( "Kezdés", "Start" ), () => this.start(), true );
      add( L( "Mégsem", "Cancel" ), () => this.cancel(), false );
      this.sizer.add( buttons );
      this.setScaledMinSize( 620, 220 );
      this.adjustToContents();
   }

   start()
   {
      let w = {};
      for ( let k in this.combos )
      {
         let c = this.combos[k];
         if ( c.combo.currentItem > 0 )
            w[k] = c.list[ c.combo.currentItem - 1 ];
      }
      HK.rgbKalibral = !!this.calibrate.checked;
      this.choice = w;
      this.ok();
   }
}

// Hibaüzenet, ha a kiválasztás nem használható, különben null.
function hkCheckChoice( w )
{
   if ( !w.H || !( w.S || w.O ) )
      return L( "Válaszd ki a H-alfa képet, és mellé a SII vagy az OIII képet.", "Select the H-alpha image and also the SII or the OIII image." );
   let names = hkChannels( w );
   if ( names.some( ( k, i ) => names.some( ( q, j ) => j > i && w[k].mainView.id == w[q].mainView.id ) ) )
      return L( "Ugyanazt a képet két szűrőhöz is megadtad.", "The same image is selected for two filters." );
   let a = w.H.mainView.image;
   for ( let k in w )
      if ( w[k].mainView.image.width != a.width || w[k].mainView.image.height != a.height )
         return L( "A képek mérete eltér (%1). Előbb a StarAlignmenttel igazítsd őket egymáshoz.", "The images differ in size (%1). Align them with StarAlignment first.", w[k].mainView.id );
   return null;
}

// Egymáson vannak-e a csillagok? 16 kis mezőben összeveti a legfényesebb pont helyét.
// Eredmény: az egyező mezők aránya, vagy null, ha kevés a csillag az ítélethez.
function hkAligned( A, B )
{
   let a = A.mainView.image, b = B.mainView.image;
   let size = Math.min( 128, Math.floor( Math.min( a.width, a.height )/6 ) );
   let peak = ( img, x0, y0 ) => {
      let best = -1, x1 = 0, y1 = 0, all = [];
      for ( let y = 0; y < size; ++y )
         for ( let x = 0; x < size; ++x )
         {
            let v = img.sample( x0 + x, y0 + y, 0 );
            if ( ( x + y ) % 7 == 0 )
               all.push( v );
            if ( v > best )
            {
               best = v;
               x1 = x;
               y1 = y;
            }
         }
      hkSort( all );
      let med = hkQuantile( all, 0.5 ), spread = hkQuantile( all, 0.84 ) - med;
      return { x: x1, y: y1, star: best - med > 12*Math.max( spread, 1.0e-7 ) };
   };
   let n = 0, same = 0;
   for ( let i = 0; i < 16; ++i )
   {
      let x0 = Math.floor( ( i % 4 + 1 )*a.width/5 - size/2 ), y0 = Math.floor( ( Math.floor( i/4 ) + 1 )*a.height/5 - size/2 );
      let p = peak( a, x0, y0 ), q = peak( b, x0, y0 );
      if ( !p.star || !q.star )
         continue;
      ++n;
      if ( Math.abs( p.x - q.x ) <= 3 && Math.abs( p.y - q.y ) <= 3 )
         ++same;
   }
   return n < 5 ? null : same/n;
}

// A kezdőablak és az ellenőrzések. A kiválasztott képek, vagy semmi, ha a felhasználó kilépett.
function hkChooseSources()
{
   let windows = Array.from( ImageWindow.windows );
   let mono = windows.filter( w => w.mainView.image.numberOfChannels == 1 );
   let color = windows.filter( w => w.mainView.image.numberOfChannels >= 3 );
   if ( mono.length < 2 )
      return hkError( L( "Legalább két mono master kell: H-alfa, és mellé SII vagy OIII. Nyisd meg őket, és indítsd újra a scriptet.", "At least two mono masters are needed: H-alpha plus SII or OIII. Open them and start the script again." ) );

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

   let setup = new HKSetup( mono, color ), src, problem;
   do
   {
      setup.choice = null;
      setup.execute();
      src = setup.choice;
      if ( !src )
         return;
      problem = hkCheckChoice( src );
      if ( problem )
         hkError( problem );
   }
   while ( problem );

   let bright = Object.keys( src ).filter( k => hkMeasure( src[k].mainView.image ).med > 0.10 );
   if ( bright.length > 0 &&
        !hkAsk( L( "Már nyújtottnak látszik: %1. A script lineáris képekre készült. Folytassam így is?", "Already looks stretched: %1. The script is made for linear images. Continue anyway?", bright.map( k => src[k].mainView.id ).join( ", " ) ) ) )
      return;
   let off = Object.keys( src ).filter( k => {
      if ( k == "H" )
         return false;
      let a = hkAligned( src.H, src[k] );
      return a != null && a < 0.5;
   } );
   if ( off.length > 0 &&
        !hkAsk( L( "Úgy tűnik, nincs a H-alfához igazítva: %1. Ilyenkor előbb StarAlignment kell, különben a színek elcsúsznak. Folytassam így is?", "This does not seem to be aligned with H-alpha: %1. Run StarAlignment first, otherwise the colors will be shifted. Continue anyway?", off.map( k => src[k].mainView.id ).join( ", " ) ) ) )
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
   let src = back ? back.src : hkChooseSources();
   if ( !src )
      return;

   let baseId = back ? back.baseId : src.H.mainView.id;
   if ( !back )
   {
      hkRecipe = null;
      hkPoints = null;
      hkTarget = "auto";
      hkTemps = [];
      if ( !hkStart( hkFolderSource( src ) ) )
         return;
   }
   let history = [];   // { i, state } - ide lehet visszalépni
   try
   {
      let state = back ? back.state : { w: {}, m: {}, linear: true, log: [], rec: [] };
      if ( !back )
      {
         for ( let k in src )
            state.w[k] = hkClone( src[k], "HK_" + k );
      }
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
            // Ezek nélkül a későbbi lépéseknek nincs értelme.
            if ( hkSteps[i].required )
            {
               hkError( L( "<p>Hiba ennél a lépésnél: %1</p><p>%2</p><p>Itt nem tudok továbbmenni. Az eddig elkészült képeket megnyitom.</p>",
                           "<p>Error in this step: %1</p><p>%2</p><p>I cannot continue from here. The images made so far will be opened.</p>", hkSteps[i].nev, e ) );
               break;
            }
            if ( !hkAsk( L( "<p>Hiba ennél a lépésnél: %1</p><p>%2</p><p>Kihagyjam, és menjek tovább?</p>",
                            "<p>Error in this step: %1</p><p>%2</p><p>Skip it and continue?</p>", hkSteps[i].nev, e ) ) )
               throw e;
            r = { action: "skip" };
         }

         if ( r.action == "area" )
         {
            if ( hkSteps[i].points && hkPoints )
               hkPoints.kesz = false;   // a pontok ablaka újra megjelenik
            continue;   // ugyanez a lépés újra, másik hellyel vagy pontokkal
         }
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
            let keep = Object.values( h.state.w );
            for ( let win of Object.values( state.w ) )
               if ( keep.indexOf( win ) < 0 )
                  hkClose( win );
            state = h.state;
            i = h.i;
            if ( hkSteps[i].points && hkPoints )
               hkPoints.kesz = false;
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
      hkError( L( "<p>A script leállt:</p><p>%1</p><p>Az eredeti képek változatlanok.</p>",
                  "<p>The script stopped:</p><p>%1</p><p>The original images are unchanged.</p>", e ) );
   }
   finally
   {
      for ( let w of hkWindows.slice() )
         hkClose( w );
   }
}

hkMain();
