// ============================================================================
// FITSKeywordsToText.js - FITS kulcsszavak kiírása szövegfájlba
//
// FITS és XISF fájlokból, valamint a PixInsightban megnyitott képekből olvassa ki a kulcsszavakat (név, érték, megjegyzés).
// Készíthet képenként egy txt-t, és egy közös táblázatot az összes képről.
// A képfájlokat csak olvassa, nem módosítja.
//
// Kell hozzá: PixInsight 1.9.4 vagy újabb.
// ============================================================================

#engine v8

#feature-id    FITSKeywordsToText : Utilities > FITS Keywords To Text
#feature-info  Writes the FITS keywords of FITS and XISF files and open images to text files (user interface in Hungarian and English).

var HK_TITLE   = "FITS Keywords To Text";
var HK_VERSION = "1.1";

// Közös a Guided scriptekkel, így a nyelvet csak egyszer kell kiválasztani.
var HK_LANG_KEY = "GuidedMonoProcessing/language";
var HK_EXTENSIONS = [ ".xisf", ".fits", ".fit", ".fts" ];
var hkLang = "hu";

function L( hu, en, ...args )
{
   return ( hkLang == "en" ? en : hu ).replace( /%(\d)/g, ( m, n ) => String( args[n - 1] ) );
}

function hkLoadLanguage()
{
   try
   {
      let v = String( Settings.read( HK_LANG_KEY, DataType.String ) );
      if ( v == "hu" || v == "en" )
         hkLang = v;
   }
   catch ( e )
   {
      // Nincs mentett beállítás: marad a magyar.
   }
}

function hkSetLanguage( lang )
{
   hkLang = lang;
   try
   {
      Settings.write( HK_LANG_KEY, DataType.String, lang );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A nyelvet nem sikerült megjegyezni: %1", "Could not save the language setting: %1", e ) );
   }
}

// ---------------------------------------------------------------------------
// FÁJLOK
// ---------------------------------------------------------------------------

function hkFolder( path )
{
   return path.replace( /[\/\\][^\/\\]*$/, "" );
}

function hkName( path )
{
   return path.replace( /^.*[\/\\]/, "" );
}

function hkSuffix( path )
{
   let m = /\.[^.\/\\]+$/.exec( path );
   return m ? m[0].toLowerCase() : "";
}

// A mappa képfájljai, kérésre az almappákkal együtt.
function hkListFolder( folder, recursive )
{
   folder = folder.replace( /[\/\\]$/, "" );
   let files = [], folders = [], find = new FileFind;
   if ( find.begin( folder + "/*" ) )
      do
      {
         let name = String( find.name );
         if ( name == "." || name == ".." )
            continue;
         if ( find.isDirectory )
            folders.push( folder + "/" + name );
         else if ( HK_EXTENSIONS.indexOf( hkSuffix( name ) ) >= 0 )
            files.push( folder + "/" + name );
      }
      while ( find.next() );
   find.end();
   files.sort();
   if ( recursive )
      for ( let f of folders.sort() )
         files = files.concat( hkListFolder( f, true ) );
   return files;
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

// Szabad fájlnév: meglévő fájlt nem ír felül.
function hkFreePath( base )
{
   let path = base + ".txt";
   for ( let i = 2; File.exists( path ); ++i )
      path = base + "_" + i + ".txt";
   return path;
}

// ---------------------------------------------------------------------------
// KULCSSZAVAK
// ---------------------------------------------------------------------------

// A szöveges értékek aposztrófok között vannak, a belső aposztróf kettőzve.
function hkValue( text )
{
   text = String( text === undefined || text === null ? "" : text ).trim();
   let m = /^'([\s\S]*)'$/.exec( text );
   return m ? m[1].replace( /''/g, "'" ).trim() : text;
}

function hkClean( list )
{
   let out = [];
   for ( let i = 0; i < list.length; ++i )
      out.push( { name: String( list[i].name ).trim().toUpperCase(),
                  value: hkValue( list[i].value ).replace( /[\t\r\n]+/g, " " ),
                  comment: String( list[i].comment || "" ).trim().replace( /[\t\r\n]+/g, " " ) } );
   return out;
}

// Egy listaelem: fájl a lemezről, vagy a PixInsightban megnyitott kép (win). A mappa üres, ha a kép még nincs elmentve.
function hkFileItem( path )
{
   return { key: path, label: path, name: hkName( path ), folder: hkFolder( path ), path: path, win: null };
}

function hkWindowItem( win )
{
   let id = String( win.mainView.id ), path = String( win.filePath || "" );
   return { key: "view:" + id, label: "[" + L( "nyitott kép", "open image" ) + "]  " + id + ( path ? "  (" + hkName( path ) + ")" : "" ),
            name: id, folder: path ? hkFolder( path ) : "", path: path, win: win };
}

// Csak a fejlécet olvassa, a képpontokat nem tölti be.
function hkReadHeader( path )
{
   let format = new FileFormat( hkSuffix( path ), true/*toRead*/, false/*toWrite*/ );
   if ( format.isNull )
      throw new Error( L( "nem olvasható formátum", "unreadable format" ) );
   let file = new FileFormatInstance( format );
   if ( file.isNull )
      throw new Error( L( "nem olvasható formátum", "unreadable format" ) );
   let images = file.open( path, "verbosity 0" );
   if ( !images || images.length < 1 )
      throw new Error( L( "a fájl nem nyitható meg", "the file cannot be opened" ) );
   try
   {
      return hkClean( file.keywords );
   }
   finally
   {
      file.close();
   }
}

// Tartalék, ha a fejléc külön nem olvasható: láthatatlanul megnyitja a képet, majd mentés nélkül bezárja.
function hkReadImage( path )
{
   let windows = ImageWindow.open( path, "", true );
   if ( !windows || windows.length < 1 )
      throw new Error( L( "a fájl nem nyitható meg", "the file cannot be opened" ) );
   try
   {
      return hkClean( windows[0].keywords );
   }
   finally
   {
      for ( let w of windows )
         w.forceClose();
   }
}

function hkKeywords( path )
{
   try
   {
      return hkReadHeader( path );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A fejléc külön nem olvasható (%1), ezért megnyitom a képet.", "The header cannot be read separately (%1), so the image will be opened.", e ) );
      return hkReadImage( path );
   }
}

// Egy kép listája, oszlopokba igazítva.
function hkFileLines( item, keys )
{
   let width = ( k, limit ) => Math.min( limit, keys.reduce( ( m, q ) => Math.max( m, q[k].length ), 5 ) );
   let a = width( "name", 30 ), b = width( "value", 40 );
   return ( item.win ? [ L( "Nyitott kép: %1", "Open image: %1", item.name ) ] : [] ).concat( item.path ? [ L( "Fájl: %1", "File: %1", item.path ) ] : [],
      [ L( "Kulcsszavak száma: %1", "Number of keywords: %1", keys.length ), "" ],
      keys.map( k => ( k.name.padEnd( a ) + "  " + k.value.padEnd( b ) + "  " + k.comment ).trimEnd() ) );
}

// Közös táblázat: soronként egy kép, oszloponként egy kulcsszó, tabulátorral elválasztva.
function hkTableLines( items )
{
   let names = [];
   for ( let t of items )
      for ( let k of t.keys )
         if ( k.name && k.name != "COMMENT" && k.name != "HISTORY" && names.indexOf( k.name ) < 0 )
            names.push( k.name );
   return [ [ L( "Kép", "Image" ) ].concat( names ).join( "\t" ) ].concat( items.map( t =>
      [ t.name ].concat( names.map( n => t.keys.filter( k => k.name == n ).map( k => k.value ).join( " | " ) ) ).join( "\t" ) ) );
}

// ---------------------------------------------------------------------------
// ABLAK
// ---------------------------------------------------------------------------

// A megnyitott képek közül választ, egyszerre többet is lehet.
class HKWindowDialog extends Dialog
{
   constructor( windows )
   {
      super();
      this.windowTitle = HK_TITLE;
      this.head = new Label( this );
      this.head.text = L( "Melyik megnyitott képeket adjam hozzá? Többet is kijelölhetsz.", "Which open images should be added? You can select more than one." );
      this.list = new TreeBox( this );
      this.list.numberOfColumns = 1;
      this.list.headerVisible = false;
      this.list.rootDecoration = false;
      this.list.multipleSelection = true;
      this.list.setScaledMinSize( 420, 220 );
      let active = ImageWindow.activeWindow, activeId = active && !active.isNull ? String( active.mainView.id ) : "";
      for ( let w of windows )
      {
         let node = new TreeBoxNode( this.list ), id = String( w.mainView.id );
         node.setText( 0, id + ( w.filePath ? "  (" + hkName( String( w.filePath ) ) + ")" : "" ) );
         node.selected = id == activeId || windows.length == 1;
      }
      this.okButton = new PushButton( this );
      this.okButton.text = L( "Hozzáadás", "Add" );
      this.okButton.defaultButton = true;
      this.okButton.onClick = () => this.ok();
      this.cancelButton = new PushButton( this );
      this.cancelButton.text = L( "Mégsem", "Cancel" );
      this.cancelButton.onClick = () => this.cancel();
      let bottom = new HorizontalSizer;
      bottom.spacing = 8;
      bottom.addStretch();
      bottom.add( this.okButton );
      bottom.add( this.cancelButton );
      this.sizer = new VerticalSizer;
      this.sizer.margin = 12;
      this.sizer.spacing = 10;
      this.sizer.add( this.head );
      this.sizer.add( this.list, 100 );
      this.sizer.add( bottom );
      this.adjustToContents();
   }
}

class HKKeywordDialog extends Dialog
{
   constructor()
   {
      super();
      this.files = [];
      this.folder = "";
      this.spare = "";   // ide kerül, ami még nincs elmentve, ezért nincs mappája
      this.windowTitle = HK_TITLE + " " + HK_VERSION;

      this.head = new Label( this );
      this.head.wordWrapping = true;
      this.langButtons = [ "hu", "en" ].map( lang => {
         let b = new PushButton( this );
         b.text = lang.toUpperCase();
         b.onClick = () => {
            hkSetLanguage( lang );
            this.refresh();
         };
         return b;
      } );

      this.list = new TreeBox( this );
      this.list.numberOfColumns = 1;
      this.list.headerVisible = false;
      this.list.rootDecoration = false;
      this.list.alternateRowColor = true;
      this.list.multipleSelection = true;
      this.list.setScaledMinSize( 640, 260 );

      let button = f => {
         let b = new PushButton( this );
         b.onClick = f;
         return b;
      };
      this.addButton = button( () => {
         let d = new OpenFileDialog;
         d.caption = L( "Képfájlok kijelölése", "Select image files" );
         d.multipleSelections = true;
         d.filters = [ [ "FITS, XISF", "*.xisf", "*.fits", "*.fit", "*.fts" ] ];
         if ( d.execute() )
            this.add( d.fileNames || d.filePaths || [] );
      } );
      this.viewButton = button( () => {
         let windows = Array.from( ImageWindow.windows );
         if ( !windows.length )
         {
            ( new MessageBox( L( "Nincs megnyitott kép.", "There are no open images." ), HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
            return;
         }
         let d = new HKWindowDialog( windows );
         if ( d.execute() )
            this.addItems( windows.filter( ( w, i ) => d.list.child( i ).selected ).map( hkWindowItem ) );
      } );
      this.folderButton = button( () => {
         let d = new GetDirectoryDialog;
         d.caption = L( "Melyik mappa képeit adjam hozzá?", "Which folder should be added?" );
         if ( d.execute() )
            this.add( hkListFolder( String( d.directory ), this.recursive.checked ) );
      } );
      this.removeButton = button( () => {
         let keep = [];
         for ( let i = 0; i < this.list.numberOfChildren; ++i )
            if ( !this.list.child( i ).selected )
               keep.push( this.files[i] );
         this.files = keep;
         this.refresh();
      } );
      this.clearButton = button( () => {
         this.files = [];
         this.refresh();
      } );
      this.recursive = new CheckBox( this );
      this.recursive.checked = true;

      this.single = new CheckBox( this );
      this.single.checked = true;
      this.single.onCheck = () => this.refresh();
      this.table = new CheckBox( this );
      this.table.checked = false;
      this.table.onCheck = () => this.refresh();

      this.target = new Label( this );
      this.targetButton = button( () => {
         let d = new GetDirectoryDialog;
         d.caption = L( "Hová kerüljenek a szövegfájlok?", "Where should the text files be saved?" );
         if ( d.execute() )
         {
            this.folder = String( d.directory ).replace( /[\/\\]$/, "" );
            this.refresh();
         }
      } );
      this.besideButton = button( () => {
         this.folder = "";
         this.refresh();
      } );
      this.startButton = button( () => {
         if ( !this.folder && this.files.some( f => !f.folder ) )
         {
            let d = new GetDirectoryDialog;
            d.caption = L( "Van még el nem mentett kép. Hová kerüljön a szövegfájlja?", "Some images have not been saved yet. Where should their text files go?" );
            if ( !d.execute() )
               return;
            this.spare = String( d.directory ).replace( /[\/\\]$/, "" );
         }
         this.ok();
      } );
      this.startButton.defaultButton = true;
      this.cancelButton = button( () => this.cancel() );

      let row = ( ...controls ) => {
         let s = new HorizontalSizer;
         s.spacing = 8;
         for ( let c of controls )
            if ( c === null )
               s.addStretch();
            else
               s.add( c );
         return s;
      };
      let top = new HorizontalSizer;
      top.spacing = 8;
      top.add( this.head, 100 );
      for ( let b of this.langButtons )
         top.add( b );
      this.sizer = new VerticalSizer;
      this.sizer.margin = 12;
      this.sizer.spacing = 10;
      this.sizer.add( top );
      this.sizer.add( this.list, 100 );
      this.sizer.add( row( this.viewButton, this.addButton, this.folderButton, this.recursive, null ) );
      this.sizer.add( row( this.removeButton, this.clearButton, null ) );
      this.sizer.add( this.single );
      this.sizer.add( this.table );
      this.sizer.add( row( this.target, null, this.targetButton, this.besideButton ) );
      this.sizer.add( row( null, this.startButton, this.cancelButton ) );
      this.refresh();
      this.adjustToContents();
   }

   add( paths )
   {
      this.addItems( Array.from( paths, p => hkFileItem( String( p ) ) ) );
   }

   addItems( items )
   {
      let n = this.files.length;
      for ( let t of items )
         if ( !this.files.some( f => f.key == t.key ) )
            this.files.push( t );
      this.refresh();
      if ( this.files.length == n )
         ( new MessageBox( L( "Nem került új kép a listába.", "No new images were added to the list." ), HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
   }

   refresh()
   {
      this.head.text = L( "A FITS kulcsszavakat írja ki szövegfájlba FITS és XISF fájlokból vagy megnyitott képekből. Képek a listában: %1", "Writes the FITS keywords of FITS and XISF files or open images to text files. Images in the list: %1", this.files.length );
      this.langButtons.forEach( ( b, i ) => { b.enabled = hkLang != [ "hu", "en" ][i]; } );
      this.viewButton.text = L( "Megnyitott képek...", "Open images..." );
      this.addButton.text = L( "Fájlok hozzáadása...", "Add files..." );
      this.folderButton.text = L( "Mappa hozzáadása...", "Add folder..." );
      this.recursive.text = L( "almappákkal együtt", "include subfolders" );
      this.removeButton.text = L( "Kijelölt törlése a listából", "Remove selected" );
      this.clearButton.text = L( "Lista ürítése", "Clear list" );
      this.single.text = L( "Külön txt minden képhez", "A separate txt for each image" );
      this.table.text = L( "Közös táblázat: soronként egy kép, oszloponként egy kulcsszó", "One table: a row for each image, a column for each keyword" );
      this.target.text = L( "Mentés helye: %1", "Save to: %1", this.folder || L( "a képek mellé", "next to the images" ) );
      this.targetButton.text = L( "Másik mappa...", "Another folder..." );
      this.besideButton.text = L( "A képek mellé", "Next to the images" );
      this.besideButton.enabled = this.folder != "";
      this.startButton.text = L( "Kiírás", "Write" );
      this.startButton.enabled = this.files.length > 0 && ( this.single.checked || this.table.checked );
      this.cancelButton.text = L( "Bezárás", "Close" );
      this.list.clear();
      for ( let f of this.files )
         ( new TreeBoxNode( this.list ) ).setText( 0, f.label );
   }
}

// ---------------------------------------------------------------------------
// FUTTATÁS
// ---------------------------------------------------------------------------

function hkRun( files, folder, spare, single, table )
{
   let items = [], written = [], failed = [];
   console.show();
   for ( let item of files )
   {
      try
      {
         let keys = item.win ? hkClean( item.win.keywords ) : hkKeywords( item.path );
         items.push( { name: item.name, keys: keys } );
         console.writeln( L( "%1: %2 kulcsszó", "%1: %2 keywords", item.name, keys.length ) );
         if ( single )
         {
            // A kiterjesztés is a névben marad, így az azonos nevű FITS és XISF nem keveredik.
            let out = hkFreePath( ( folder || item.folder || spare ) + "/" + item.name + "_keywords" );
            hkWriteText( out, hkFileLines( item, keys ) );
            written.push( out );
         }
      }
      catch ( e )
      {
         failed.push( item.name );
         console.warningln( "** " + item.label + ": " + e );
      }
      processEvents();
   }
   if ( table && items.length )
   {
      let out = hkFreePath( ( folder || files[0].folder || spare ) + "/FITS_keywords_table" );
      try
      {
         hkWriteText( out, hkTableLines( items ) );
         written.push( out );
      }
      catch ( e )
      {
         failed.push( hkName( out ) );
         console.warningln( "** " + out + ": " + e );
      }
   }
   for ( let w of written )
      console.noteln( "* " + w );
   return { written: written, failed: failed };
}

function hkMain()
{
   hkLoadLanguage();
   let d = new HKKeywordDialog;
   if ( !d.execute() )
      return;
   let r = hkRun( d.files, d.folder, d.spare, d.single.checked, d.table.checked );
   let text = L( "Elkészült szövegfájlok: %1", "Text files written: %1", r.written.length );
   if ( r.written.length )
      text += "\n" + r.written[r.written.length - 1];
   if ( r.failed.length )
      text += "\n\n" + L( "Nem sikerült: %1. A részletek a konzolon vannak.", "Failed: %1. See the console for details.", r.failed.slice( 0, 5 ).join( ", " ) + ( r.failed.length > 5 ? ", ..." : "" ) );
   ( new MessageBox( text, HK_TITLE, r.failed.length ? StdIcon.Warning : StdIcon.Information, StdButton.Ok ) ).execute();
}

hkMain();
