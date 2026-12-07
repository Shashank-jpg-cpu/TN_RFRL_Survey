/**
 * i18n.js - Complete Portal Localization Engine (Tamil + Simple English)
 * Translates all UI labels, buttons, tables, modals, alerts, confirms, prompts & toast messages
 * without touching KML geometry, boundary names, or cloud sync logic.
 */
(function () {
    const LANG_STORAGE_KEY = 'tn_rfrl_lang_v1';
    let currentLang = 'en';
    try {
        const saved = localStorage.getItem(LANG_STORAGE_KEY);
        if (saved === 'ta' || saved === 'en') currentLang = saved;
    } catch (e) {}

    // WeakMaps preserve original source English text so switching EN <-> TA never corrupts text
    const origTextMap = new WeakMap();
    const origPlaceholderMap = new WeakMap();
    const origTitleMap = new WeakMap();

    // 1. Exact String Dictionary: Original English -> { en: Simple English, ta: Tamil }
    const EXACT_DICT = {
        // Header & Global
        "TN FOREST DEPARTMENT": { en: "TN FOREST DEPARTMENT", ta: "தமிழ்நாடு வனத்துறை" },
        "TAMIL NADU FOREST DEPARTMENT": { en: "TAMIL NADU FOREST DEPARTMENT", ta: "தமிழ்நாடு வனத்துறை" },
        "RF / RL BOUNDARY SURVEY & REVISION PLATFORM": { en: "RF / RL BOUNDARY SURVEY & REVISION PLATFORM", ta: "காப்புக்காடு (RF / RL) எல்லை அளவீடு & சரிபார்ப்பு தளம்" },
        "Boundary Survey & Revision Portal": { en: "Boundary Survey & Revision Portal", ta: "காப்புக்காடு எல்லை அளவீட்டு தளம்" },
        "Secure Role-Based Cadastral Authentication": { en: "Simple & Secure Department Login", ta: "பாதுகாப்பான வனத்துறை உள்நுழைவு" },
        "Refresh Database": { en: "Refresh Data", ta: "தகவல் புதுப்பி" },
        "Refresh": { en: "Refresh", ta: "புதுப்பி" },
        "Install Mobile App": { en: "Install App", ta: "மொபைல் ஆப் நிறுவ" },
        "RTK Mode": { en: "High-Accuracy GPS", ta: "துல்லிய GPS" },
        "ONLINE": { en: "ONLINE", ta: "ஆன்லைன்" },
        "OFFLINE": { en: "OFFLINE", ta: "ஆஃப்லைன்" },
        "Logout": { en: "Logout", ta: "வெளியேறு" },
        "Panel": { en: "Menu", ta: "மெனு" },
        "Close": { en: "Close", ta: "மூடு" },
        "SURVEY CONTROLS": { en: "SURVEY CONTROLS", ta: "அளவீட்டு கட்டுப்பாடுகள்" },
        "No Active Boundary": { en: "No Boundary Selected", ta: "எல்லை தேர்வு செய்யவில்லை" },
        "TN Forest Department": { en: "TN Forest Department", ta: "தமிழ்நாடு வனத்துறை" },
        "My Location": { en: "My Location", ta: "என் இடம்" },
        "Undo": { en: "Undo", ta: "பின்செல்" },
        "Done": { en: "Done", ta: "முடிந்தது" },
        "Cancel": { en: "Cancel", ta: "ரத்து செய்" },
        "Accept": { en: "Accept", ta: "ஏற்றுக்கொள்" },
        "Reject": { en: "Reject", ta: "நிராகரி" },
        "Preview": { en: "View", ta: "பார்வை" },
        "Edit": { en: "Edit", ta: "திருத்து" },
        "Delete": { en: "Delete", ta: "நீக்கு" },
        "Rename": { en: "Rename", ta: "பெயர் மாற்று" },
        "Revoke": { en: "Remove", ta: "நீக்கு" },
        "Sync Cloud": { en: "Sync Cloud", ta: "கிளவுட் ஒத்திசை" },
        "All 51 Divisions": { en: "All 51 Divisions", ta: "அனைத்து 51 கோட்டங்கள்" },
        "All Ranges": { en: "All Ranges", ta: "அனைத்து சரகங்கள்" },
        "All Ranges in Division": { en: "All Ranges in Division", ta: "கோட்டத்தின் அனைத்து சரகங்கள்" },
        "ADMIN": { en: "ADMIN", ta: "நிர்வாகி" },
        "DFO": { en: "DFO", ta: "DFO" },
        "FIELD": { en: "FIELD", ta: "களப் பணியாளர்" },
        "Voice Guidance: ON": { en: "Voice Guidance: ON", ta: "குரல் வழிகாட்டி: ஆன்" },
        "Voice Guidance: OFF": { en: "Voice Guidance: OFF", ta: "குரல் வழிகாட்டி: ஆஃப்" },
        "Test Sound": { en: "Test Sound", ta: "ஒலி சோதனை" },
        "Next Pillar:": { en: "Next Pillar:", ta: "அடுத்த தூண்:" },

        // Login Screen
        "Select Portal Role": { en: "Who is Logging In?", ta: "பதவியை தேர்வு செய்யவும்" },
        "DFO Portal": { en: "DFO Officer", ta: "DFO அதிகாரி" },
        "Field Officer": { en: "Field Staff", ta: "களப் பணியாளர்" },
        "Select Forest Division": { en: "Select Forest Division", ta: "வனக் கோட்டத்தை தேர்வு செய்யவும்" },
        "Assigned Range": { en: "Select Range", ta: "சரகத்தை தேர்வு செய்யவும்" },
        "DFO Username": { en: "DFO Username", ta: "DFO பயனர் பெயர்" },
        "Enter DFO Username": { en: "Enter DFO Username", ta: "DFO பயனர் பெயரை உள்ளிடவும்" },
        "Enter DFO Password": { en: "Enter DFO Password", ta: "DFO கடவுச்சொல்லை உள்ளிடவும்" },
        "Field Officer Username": { en: "Field Staff Username", ta: "களப் பணியாளர் பெயர்" },
        "Enter Field Officer Username": { en: "Enter Field Staff Username", ta: "களப் பணியாளர் பெயரை உள்ளிடவும்" },
        "Enter Field Officer Password": { en: "Enter Field Staff Password", ta: "கடவுச்சொல்லை உள்ளிடவும்" },
        "Officer Password": { en: "Password", ta: "கடவுச்சொல்" },
        "Enter Password": { en: "Enter Password", ta: "கடவுச்சொல்லை உள்ளிடவும்" },
        "Install Mobile App: TN RFRL Survey": { en: "Install Mobile App: TN RFRL Survey", ta: "மொபைல் ஆப் நிறுவ: TN RFRL Survey" },
        "Sync Latest Cloud Database (All 51 Divisions)": { en: "Refresh Cloud Data (All 51 Divisions)", ta: "புதிய மேகத் தகவலை பெறுக (51 கோட்டங்கள்)" },
        "Access Department Portal": { en: "Login to Portal", ta: "உள்நுழையவும்" },
        "Install Mobile App (TN RFRL Survey)": { en: "Install Mobile App (TN RFRL Survey)", ta: "மொபைல் ஆப் நிறுவ (TN RFRL Survey)" },
        "Tap to Add to Android Home Screen • Offline Ready": { en: "Tap to add to phone screen • Works offline", ta: "போன் திரையில் சேர்க்க தட்டவும் • ஆஃப்லைனில் இயங்கும்" },

        // Admin Dashboard
        "Admin Dashboard": { en: "Admin Dashboard", ta: "தலைமை நிர்வாகப் பலகை" },
        "View Satellite Map": { en: "Open Map View", ta: "செயற்கைக்கோள் வரைபடம்" },
        "Total Uploaded RFs": { en: "Total RFs", ta: "மொத்த RF காடுகள்" },
        "Total Uploaded RLs": { en: "Total RLs", ta: "மொத்த RL நிலங்கள்" },
        "Stage 1 Pending (Field)": { en: "Waiting for Field Survey", ta: "கள அளவீடு நிலுவை (நிலை 1)" },
        "Stage 1 Completed": { en: "Field Survey Done", ta: "கள அளவீடு முடிந்தது (நிலை 1)" },
        "Stage 2 Pending (DFO)": { en: "Waiting for DFO Approval", ta: "DFO ஒப்புதல் நிலுவை (நிலை 2)" },
        "Stage 2 Finalized": { en: "Fully Approved", ta: "DFO இறுதி ஒப்புதல் முடிந்தது" },
        "51 Divisions Boundaries Matrix": { en: "All 51 Divisions List", ta: "51 கோட்ட எல்லைகள் பட்டியல்" },
        "Upload Master KML": { en: "Upload KML File", ta: "KML கோப்பு பதிவேற்று" },
        "DFO & Range Staff Directory": { en: "DFO & Staff List", ta: "DFO மற்றும் பணியாளர்கள்" },
        "Export Reports (Excel & PDF)": { en: "Download Reports (Excel / PDF)", ta: "அறிக்கைகள் (Excel & PDF)" },
        "Filter Division:": { en: "Division:", ta: "கோட்டம்:" },
        "Filter Range:": { en: "Range:", ta: "சரகம்:" },
        "Boundary Type:": { en: "Type (RF / RL):", ta: "எல்லை வகை:" },
        "Verification Stage:": { en: "Survey Status:", ta: "சரிபார்ப்பு நிலை:" },
        "Search:": { en: "Search:", ta: "தேடு:" },
        "Search RF name, range, division...": { en: "Type forest, range or division name...", ta: "காடு, சரகம், கோட்டம் தேடவும்..." },
        "All Types (RF & RL)": { en: "All Types (RF & RL)", ta: "அனைத்து வகைகள் (RF & RL)" },
        "Reserved Forests (RF)": { en: "Reserved Forests (RF)", ta: "காப்புக்காடுகள் (RF)" },
        "Reserved Lands (RL)": { en: "Reserved Lands (RL)", ta: "காப்பு நிலங்கள் (RL)" },
        "All Verification Stages": { en: "All Statuses", ta: "அனைத்து நிலைகள்" },
        "Stage 1 Pending (Field Survey Pending)": { en: "Waiting for Field Survey", ta: "நிலை 1 நிலுவை (கள அளவீடு)" },
        "Stage 1 Done • Stage 2 Pending (In DFO Queue)": { en: "Field Done • Waiting DFO", ta: "களம் முடிந்தது • DFO நிலுவை" },
        "Stage 2 Finalized (Fully Completed)": { en: "Approved & Finalized", ta: "முழுமையாக முடிந்தது (DFO)" },
        "Delete All": { en: "Delete All", ta: "அனைத்தையும் நீக்கு" },
        "Boundaries": { en: "Boundaries", ta: "எல்லைகள்" },
        "Showing": { en: "Showing", ta: "காட்டுகிறது:" },
        "No boundaries match the current filter.": { en: "No boundaries found for this filter.", ta: "இந்த தேடலில் எல்லைகள் எதுவும் இல்லை." },
        "RF / RL Boundary Name": { en: "Forest Name", ta: "காப்புக்காடு / எல்லை பெயர்" },
        "Division": { en: "Division", ta: "கோட்டம்" },
        "Range": { en: "Range", ta: "சரகம்" },
        "Area (Ha)": { en: "Area (Ha)", ta: "பரப்பளவு (ஹெ.)" },
        "Cairns": { en: "Pillars", ta: "தூண்கள்" },
        "Stage 1 (Field Survey)": { en: "Field Survey (Step 1)", ta: "நிலை 1 (கள அளவீடு)" },
        "Stage 2 (DFO Review)": { en: "DFO Approval (Step 2)", ta: "நிலை 2 (DFO ஆய்வு)" },
        "Actions": { en: "Actions", ta: "செயல்கள்" },
        "Rows:": { en: "Show:", ta: "வரிசை:" },
        "All": { en: "All", ta: "அனைத்தும்" },
        "Completed": { en: "Done", ta: "முடிந்தது" },
        "Pending": { en: "Pending", ta: "நிலுவையில்" },
        "Finalized": { en: "Approved", ta: "இறுதியானது" },
        "Awaiting Field Survey": { en: "Waiting for Field Staff", ta: "களப் பணியாளர் வரவு காத்திருப்பு" },
        "In DFO Queue": { en: "Waiting for DFO", ta: "DFO ஒப்புதல் காத்திருப்பு" },
        "Audit & Inspect": { en: "Check Map", ta: "ஆய்வு & ஒப்பீடு" },
        "Final KML": { en: "Download KML", ta: "இறுதி KML" },
        "Locked": { en: "Locked", ta: "பூட்டப்பட்டது" },
        "General": { en: "General", ta: "பொது" },

        // Admin Upload Tab
        "Upload Official Master Baseline KML": { en: "Upload Master Forest KML File", ta: "அரசு எல்லை KML கோப்பை பதிவேற்றவும்" },
        "Assign baseline RF/RL boundary to specific Division and Range. Automatically routes to DFO & field staff.": { en: "Select Division and Range and upload KML. It goes directly to DFO & Field Staff.", ta: "கோட்டம் மற்றும் சரகத்தை தேர்வு செய்து KML பதிவேற்றவும். இது தானாகவே DFO மற்றும் களப் பணியாளருக்கு செல்லும்." },
        "Target Forest Division (1 of 51)": { en: "Select Division (1 of 51)", ta: "கோட்டம் தேர்வு (51-ல் ஒன்று)" },
        "Target Range in Division": { en: "Select Range in Division", ta: "சரகம் தேர்வு" },
        "RF / RL Boundary Name": { en: "Forest Boundary Name", ta: "காடு / எல்லை பெயர்" },
        "e.g. Vellore RF Block 1": { en: "e.g. Vellore RF Block 1", ta: "உதா: Vellore RF Block 1" },
        "Choose Master KML / GeoJSON File": { en: "Pick KML / KMZ File", ta: "KML / KMZ கோப்பை தேர்வு செய்" },
        "Accepts official .kml, .kmz (Google Earth), .geojson, .json perimeter files": { en: "Supports .kml, .kmz (Google Earth), .geojson files", ta: ".kml, .kmz (Google Earth), .geojson கோப்புகள் ஏற்கப்படும்" },

        // Admin Staff Directory & Export Tab
        "DFO & Range Field Officers Allocation Directory": { en: "Division DFO & Field Staff List", ta: "கோட்ட DFO மற்றும் களப் பணியாளர்கள் பட்டியல்" },
        "Review which Division DFO has how many field officers working for each range.": { en: "See all field officers created by each Division DFO.", ta: "ஒவ்வொரு கோட்டத்திலும் உள்ள களப் பணியாளர்களின் எண்ணிக்கையை பார்க்கவும்." },
        "Division Scope:": { en: "Filter Division:", ta: "கோட்டம்:" },
        "No division records found.": { en: "No division records found.", ta: "கோட்ட தகவல்கள் இல்லை." },
        "Customizable Excel & PDF Report Generator": { en: "Download Excel & PDF Reports", ta: "Excel மற்றும் PDF அறிக்கை உருவாக்கி" },
        "Filter verification stages, choose exact columns, and export formal reports.": { en: "Choose status, select columns, and download Excel or PDF report.", ta: "நிலையை தேர்வு செய்து Excel அல்லது PDF அறிக்கையை பதிவிறக்கவும்." },
        "Filter by Stage:": { en: "Survey Status:", ta: "நிலை:" },
        "Filter by Division Scope:": { en: "Division:", ta: "கோட்டம்:" },
        "All Uploaded RF/RL Boundaries": { en: "All Boundaries", ta: "அனைத்து எல்லைகளும்" },
        "All Pending (Stage 1 or Stage 2 Pending)": { en: "All Pending Surveys", ta: "நிலுவையில் உள்ள அனைத்தும்" },
        "Stage 1 Completed List": { en: "Field Survey Completed", ta: "கள அளவீடு முடிந்தவை" },
        "Stage 1 Done but Stage 2 Pending (In DFO Queue)": { en: "Field Done • Waiting DFO", ta: "களம் முடிந்தது • DFO நிலுவை" },
        "Fully Completed List (Stage 1 & Stage 2 Finalized)": { en: "Fully Approved (Stage 1 & 2)", ta: "முழுமையாக முடிந்தவை" },
        "Select Columns to Include in Report:": { en: "Select Columns for Report:", ta: "அறிக்கையில் சேர்க்க வேண்டிய நெடுவரிசைகள்:" },
        "Choose All": { en: "Select All", ta: "அனைத்தும் தேர்வு" },
        "Remove All": { en: "Clear All", ta: "அனைத்தும் நீக்கு" },
        "Export Excel Spreadsheet (.xlsx/CSV)": { en: "Download Excel (.CSV)", ta: "Excel பதிவிறக்கம் (.CSV)" },
        "Export Official PDF Audit Report": { en: "Download Official PDF Report", ta: "அதிகாரப்பூர்வ PDF அறிக்கை" },

        // DFO Portal
        "DFO Boundary Management": { en: "DFO Boundary Control", ta: "DFO எல்லை மேலாண்மை" },
        "Division:": { en: "Division:", ta: "கோட்டம்:" },
        "Filter by Range": { en: "Select Range", ta: "சரகம் வாரியாக" },
        "Select RF / RL Boundary": { en: "Choose Forest Boundary", ta: "காப்புக்காடு எல்லையை தேர்வு செய்" },
        "No boundaries loaded": { en: "No boundaries available", ta: "எல்லைகள் இல்லை" },
        "No RF/RL boundaries in database": { en: "No boundaries in this range yet", ta: "இந்த சரகத்தில் எல்லைகள் இல்லை" },
        "Range:": { en: "Range:", ta: "சரகம்:" },
        "Total Cairns / Vertices:": { en: "Total Boundary Pillars:", ta: "மொத்த எல்லை தூண்கள்:" },
        "Dispute / Flagged Points:": { en: "Pillars Needing Check:", ta: "சரிபார்க்க வேண்டிய தூண்கள்:" },
        "Total Area:": { en: "Total Area:", ta: "மொத்த பரப்பளவு:" },
        "📥 Download Satellite Map for Offline": { en: "Save Satellite Map Offline", ta: "📥 ஆஃப்லைன் செயற்கைக்கோள் வரைபடம் சேமி" },
        "ACTION REQUIRED": { en: "CHECK NEEDED", ta: "சரிபார்க்க வேண்டும்" },
        "ACTION REQUIRED (Field GPS Needed)": { en: "CHECK NEEDED (Field GPS)", ta: "கள GPS சரிபார்ப்பு தேவை" },
        "Standard Verified Cairn": { en: "Verified Pillar", ta: "சரிபார்க்கப்பட்ட தூண்" },
        "Mark Point as Verified": { en: "Mark Pillar OK", ta: "தூண் சரி எனக் குறி" },
        "Drag on map OR Type Coordinates:": { en: "Move Pin on Map OR Type GPS:", ta: "வரைபடத்தில் நகர்த்தவும் அல்லது GPS உள்ளிடவும்:" },
        "Latitude (10 Decimals)": { en: "Latitude (North-South)", ta: "அட்சரேகை (Latitude)" },
        "Longitude (10 Decimals)": { en: "Longitude (East-West)", ta: "தீர்க்கரேகை (Longitude)" },
        "Fix & Update Point Coordinates": { en: "Save Pillar Location", ta: "தூண் இடத்தை சேமி" },
        "Snap to My Live GPS (Standing Position)": { en: "Use My Standing GPS Location", ta: "நான் நிற்கும் GPS இடத்தை பதிவு செய்" },
        "Undo Last Vertex Edit": { en: "Undo Last Move", ta: "கடைசி மாற்றத்தை பின்செல்" },
        "Toggle Red Action Flag": { en: "Mark / Unmark Needs Check", ta: "சிவப்பு எச்சரிக்கை குறியிடு/நீக்கு" },
        "Delete Selected Point": { en: "Delete This Pillar", ta: "தேர்ந்தெடுத்த தூணை நீக்கு" },
        "Red Flashing Points:": { en: "Red Points:", ta: "சிவப்பு புள்ளிகள்:" },
        "Need field GPS ground verification": { en: "Need field GPS check", ta: "கள GPS சரிபார்ப்பு தேவை" },
        "Blue Points:": { en: "Blue Points:", ta: "நீலப் புள்ளிகள்:" },
        "Standard verified boundary cairns": { en: "Verified pillars", ta: "சரிபார்க்கப்பட்ட எல்லை தூண்கள்" },
        "Field Officer Submissions": { en: "Field Staff Submissions", ta: "களப் பணியாளர் அனுப்பியவை" },
        "No pending field surveys.": { en: "No pending field surveys.", ta: "நிலுவையில் உள்ள கள அளவீடுகள் இல்லை." },
        "Field Staff Access Management": { en: "Manage Field Staff Logins", ta: "களப் பணியாளர் உள்நுழைவு நிர்வாகம்" },
        "Create & manage field officer logins": { en: "Add or remove range staff accounts", ta: "பணியாளர் கணக்குகளை உருவாக்க/நீக்க" },
        "Export Clean KML (Google Earth / QGIS)": { en: "Download KML File", ta: "KML கோப்பு பதிவிறக்கம்" },
        "Export Survey Coordinates (CSV)": { en: "Download Coordinates (Excel/CSV)", ta: "ஆயத்தொலைவுகள் பதிவிறக்கம் (CSV)" },

        // Field Officer Portal
        "Field Officer Ground Survey": { en: "Field Staff Ground Survey", ta: "களப் பணியாளர் எல்லை அளவீடு" },
        "Assigned Range:": { en: "Your Range:", ta: "உங்கள் சரகம்:" },
        "Edit Assigned RF Boundary": { en: "Check / Edit Existing Forest", ta: "ஒதுக்கப்பட்ட காட்டை திருத்து" },
        "New Ground Survey": { en: "Walk & Survey New Forest", ta: "புதிய கள அளவீடு தொடங்கு" },
        "Select Assigned RF / RL to Edit": { en: "Choose Your Forest Boundary", ta: "திருத்த வேண்டிய காட்டை தேர்வு செய்" },
        "Select RF boundary...": { en: "Tap to pick forest boundary...", ta: "காப்புக்காட்டை தேர்வு செய்யவும்..." },
        "Boundary:": { en: "Forest:", ta: "காடு:" },
        "Total Cairns:": { en: "Total Pillars:", ta: "மொத்த தூண்கள்:" },
        "Calculated Area:": { en: "Total Area:", ta: "பரப்பளவு:" },
        "Active Cairn": { en: "Selected Pillar", ta: "தேர்ந்தெடுத்த தூண்" },
        "Snap to My Standing GPS Location": { en: "Save My Standing GPS Here", ta: "நான் நிற்கும் இடத்தில் தூணை அமை" },
        "Submit Edited RF Boundary to DFO": { en: "Finish & Send to DFO Officer", ta: "முடித்து DFO அதிகாரிக்கு அனுப்பு" },
        "Proposed Boundary Name": { en: "New Forest Boundary Name", ta: "புதிய காட்டு எல்லை பெயர்" },
        "e.g. RF Extension Block A": { en: "e.g. Extension Block A", ta: "உதா: Extension Block A" },
        "GPS RECEIVER": { en: "PHONE GPS SIGNAL", ta: "மொபைல் GPS சிக்னல்" },
        "Waiting...": { en: "Finding GPS...", ta: "GPS தேடுகிறது..." },
        "Current Lat:": { en: "North-South (Lat):", ta: "அட்சரேகை:" },
        "Current Lon:": { en: "East-West (Lon):", ta: "தீர்க்கரேகை:" },
        "Outdoor GPS": { en: "Walk Outside (GPS)", ta: "வெளிப்புற GPS" },
        "Manual / Map Tap": { en: "Tap Map / Type GPS", ta: "வரைபடத்தில் தட்டி சேர்க்க" },
        "20-Epoch Precision Average (<1m)": { en: "High Accuracy GPS (Hold Still 15s)", ta: "மிகத் துல்லிய GPS (15 வினாடி)" },
        "Averaging Cairn Position...": { en: "Getting Accurate Location...", ta: "துல்லிய இடம் கணக்கிடப்படுகிறது..." },
        "Target Accuracy:": { en: "Goal:", ta: "இலக்கு துல்லியம்:" },
        "Tap Map to Add Point": { en: "Tap Map to Add Pillar", ta: "தூண் சேர்க்க வரைபடத்தை தட்டவும்" },
        "Add Point by Coordinates": { en: "Add Pillar by GPS Numbers", ta: "எண்கள் மூலம் தூண் சேர்க்க" },
        "Enclosed Polygon Area:": { en: "Marked Area:", ta: "குறித்த பரப்பளவு:" },
        "Undo Point": { en: "Undo Last Pillar", ta: "கடைசி தூணை நீக்கு" },
        "Reset": { en: "Clear All", ta: "அனைத்தையும் அழி" },
        "Submit to DFO Database": { en: "Send Survey to DFO", ta: "DFO-க்கு அளவீட்டை அனுப்பு" },
        "Download Local KML Backup": { en: "Save KML Copy on Phone", ta: "போனில் KML சேமிக்க" },
        'Walk to boundary cairn 1 and tap "Capture Point #1".': { en: 'Walk to Pillar #1 and tap the green button.', ta: 'முதல் தூண் அருகே சென்று பச்சை பொத்தானை அழுத்தவும்.' },

        // Modals & Preview Banners
        "Edit & Review": { en: "Edit Map", ta: "திருத்து" },
        "Save DFO Changes & Finalize": { en: "Approve & Finalize", ta: "மாற்றங்களை சேமி & இறுதி செய்" },
        "Create New Field Officer Login": { en: "Add New Field Staff", ta: "புதிய களப் பணியாளர் சேர்" },
        "Target Range": { en: "Select Range", ta: "சரகம்" },
        "Staff Full Name & Designation": { en: "Staff Name & Post", ta: "பணியாளர் பெயர் & பதவி" },
        "Staff Login Username": { en: "Login Username", ta: "பயனர் பெயர்" },
        "Staff Password": { en: "Password", ta: "கடவுச்சொல்" },
        "No field staff accounts created yet.": { en: "No field staff added yet.", ta: "களப் பணியாளர்கள் யாரும் சேர்க்கப்படவில்லை." },
        "Close Window": { en: "Close", ta: "மூடு" },
        "Got it, Back to Map": { en: "OK, Back to Map", ta: "சரி, வரைபடத்திற்கு செல்" },
        "Understood": { en: "OK, Got It", ta: "புரிந்தது" },
        "Multi-Stage Survey Audit & Visual Comparison": { en: "Compare Original vs Field vs DFO Map", ta: "எல்லை மாற்றங்கள் ஒப்பீடு & தணிக்கை" },
        "Visual Map View (4 Layers)": { en: "Map View (4 Layers)", ta: "வரைபடப் பார்வை (4 அடுக்குகள்)" },
        "Raw Coordinates & Metadata Audit": { en: "GPS Numbers & Details", ta: "GPS எண்கள் & விவரங்கள்" },
        "Download Finalized KML": { en: "Download Approved KML", ta: "இறுதி KML பதிவிறக்கம்" },
        "Final KML Locked": { en: "KML Locked (Not Approved)", ta: "KML பூட்டப்பட்டது" },
        "Close Audit Window": { en: "Close", ta: "மூடு" },
        "Stage 0: Baseline": { en: "Original KML", ta: "நிலை 0: அடிப்படை KML" },
        "Stage 1: Field Edit": { en: "Field Staff Edit", ta: "நிலை 1: கள அளவீடு" },
        "Stage 2: DFO Final": { en: "DFO Approved", ta: "நிலை 2: DFO இறுதி" },
        "Net Variation": { en: "Total Change", ta: "மொத்த மாற்றம்" },
        "Original Notified / KML": { en: "Original Government KML", ta: "அசல் அரசு KML" },
        "EXACT MATCH": { en: "EXACT MATCH", ta: "மாற்றம் இல்லை (சரி)" }
    };

    // 2. Dynamic Regex Translators (for strings containing numbers, names, coordinates)
    const REGEX_PATTERNS = [
        {
            re: /^Show(?:ing)?\s+(\d+)\s+Boundaries/i,
            en: (_, n) => `Showing ${n} Boundaries`,
            ta: (_, n) => `${n} எல்லைகள் காட்டப்படுகின்றன`
        },
        {
            re: /^\(Showing\s+(\d+)–(\d+)\s+of\s+(\d+)\s*\|\s*Page\s+(\d+)\s+of\s+(\d+)\)$/i,
            en: (_, a, b, tot, p, tp) => `(${a}–${b} of ${tot} | Page ${p}/${tp})`,
            ta: (_, a, b, tot, p, tp) => `(பக்கம் ${p}/${tp} | மொத்தம் ${tot}-ல் ${a}–${b})`
        },
        {
            re: /^Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)\s+boundaries$/i,
            en: (_, a, b, tot) => `Showing ${a}–${b} of ${tot}`,
            ta: (_, a, b, tot) => `மொத்தம் ${tot}-ல் ${a}–${b} காட்டப்படுகிறது`
        },
        {
            re: /^Page\s+(\d+)\s*\/\s*(\d+)$/i,
            en: (_, p, tp) => `Page ${p} / ${tp}`,
            ta: (_, p, tp) => `பக்கம் ${p} / ${tp}`
        },
        {
            re: /^Editing\s+Point\s*#(\d+)$/i,
            en: (_, n) => `Editing Pillar #${n}`,
            ta: (_, n) => `தூண் #${n} திருத்தம்`
        },
        {
            re: /^Point\s*#(\d+)$/i,
            en: (_, n) => `Pillar #${n}`,
            ta: (_, n) => `தூண் #${n}`
        },
        {
            re: /^Stand Here & Capture Point #(\d+)$/i,
            en: (_, n) => `Stand Here & Mark Pillar #${n}`,
            ta: (_, n) => `இங்கே நின்று தூண் #${n}-ஐ குறிக்கவும்`
        },
        {
            re: /^Tap Map to Add Point #(\d+)$/i,
            en: (_, n) => `Tap Map to Add Pillar #${n}`,
            ta: (_, n) => `தூண் #${n} சேர்க்க வரைபடத்தை தட்டவும்`
        },
        {
            re: /^Stop Pin-Drop \(Adding #(\d+)\)$/i,
            en: (_, n) => `Done Adding (Next: #${n})`,
            ta: (_, n) => `நிறுத்து (தூண் #${n})`
        },
        {
            re: /^Recorded Boundary Cairns \((\d+)\)$/i,
            en: (_, n) => `Saved Boundary Pillars (${n})`,
            ta: (_, n) => `பதிவு செய்த தூண்கள் (${n})`
        },
        {
            re: /^Field Officer Submissions \((\d+)\)$/i,
            en: (_, n) => `Field Staff Submissions (${n})`,
            ta: (_, n) => `களப் பணியாளர் அனுப்பியவை (${n})`
        },
        {
            re: /^Existing Field Officers \((\d+)\)$/i,
            en: (_, n) => `Existing Field Staff (${n})`,
            ta: (_, n) => `உள்ள களப் பணியாளர்கள் (${n})`
        },
        {
            re: /^(\d+)\s*\/\s*(\d+)\s*Active$/i,
            en: (_, a, b) => `${a} / ${b} Active`,
            ta: (_, a, b) => `${a} / ${b} பணியாளர்கள்`
        },
        {
            re: /^(\d+)\s+Staff$/i,
            en: (_, n) => `${n} Staff`,
            ta: (_, n) => `${n} பணியாளர்`
        },
        {
            re: /^(\d+)\s+Action Required$/i,
            en: (_, n) => `${n} Need Check`,
            ta: (_, n) => `${n} சரிபார்க்க வேண்டும்`
        },
        {
            re: /^Delete Selected \((\d+)\)$/i,
            en: (_, n) => `Delete Selected (${n})`,
            ta: (_, n) => `தேர்ந்தெடுத்த ${n}-ஐ நீக்கு`
        },
        {
            re: /^Log Out \(([^)]+)\)$/i,
            en: (_, u) => `Log Out (${u})`,
            ta: (_, u) => `வெளியேறு (${u})`
        },
        {
            re: /^No RFs assigned to (.+) yet$/i,
            en: (_, r) => `No forests assigned to ${r} yet`,
            ta: (_, r) => `${r} சரகத்திற்கு இன்னும் காடுகள் ஒதுக்கப்படவில்லை`
        },
        {
            re: /^(.+)\s+Range$/i,
            en: (_, r) => `${r} Range`,
            ta: (_, r) => `${r} சரகம்`
        },
        {
            re: /^✓ Cloud Sync Complete!\s*(\d+)\s+boundaries live & updated\.$/i,
            en: (_, n) => `✓ Sync Complete! ${n} boundaries updated.`,
            ta: (_, n) => `✓ ஒத்திசைவு முடிந்தது! ${n} எல்லைகள் புதுப்பிக்கப்பட்டன.`
        },
        {
            re: /^Syncing latest boundaries, staff, and updating offline map\.\.\.$/i,
            en: () => `Syncing latest boundaries and offline map...`,
            ta: () => `புதிய எல்லைகள் மற்றும் ஆஃப்லைன் வரைபடம் ஒத்திசைக்கப்படுகிறது...`
        },
        {
            re: /^Uploading to cloud:\s*(\d+)\s*\/\s*(\d+)\s*boundaries\.\.\.$/i,
            en: (_, a, b) => `Uploading to cloud: ${a} / ${b} boundaries...`,
            ta: (_, a, b) => `மேகத்திற்கு பதிவேற்றுகிறது: ${a} / ${b}...`
        },
        {
            re: /^Syncing cloud:\s*(\d+)\s*\/\s*(\d+)\s*boundaries\.\.\.$/i,
            en: (_, a, b) => `Downloading: ${a} / ${b} boundaries...`,
            ta: (_, a, b) => `பதிவிறக்குகிறது: ${a} / ${b} எல்லைகள்...`
        },
        {
            re: /^✓ Deleted "([^"]+)" permanently from cloud & all devices\.$/i,
            en: (_, name) => `✓ Deleted "${name}" permanently from all devices.`,
            ta: (_, name) => `✓ "${name}" அனைத்து கருவிகளிலிருந்தும் நிரந்தரமாக நீக்கப்பட்டது.`
        },
        {
            re: /^✓ Deleted (\d+) boundaries permanently from cloud & all devices\.$/i,
            en: (_, n) => `✓ Deleted ${n} boundaries permanently.`,
            ta: (_, n) => `✓ ${n} எல்லைகள் நிரந்தரமாக நீக்கப்பட்டன.`
        },
        {
            re: /^✓ All existing KML boundaries successfully purged!$/i,
            en: () => `✓ All boundaries deleted cleanly!`,
            ta: () => `✓ அனைத்து எல்லைகளும் நீக்கப்பட்டன!`
        },
        {
            re: /^✓ Successfully saved "([^"]+)" \(([^)]+)\) to (.+) \(([^)]+) Range\)!$/i,
            en: (_, n, t, d, r) => `✓ Saved "${n}" (${t}) to ${d} (${r} Range)!`,
            ta: (_, n, t, d, r) => `✓ "${n}" (${t}) ${d} (${r} சரகம்) சேமிக்கப்பட்டது!`
        },
        {
            re: /^✓ Successfully batch imported (\d+) boundaries into (.+)!$/i,
            en: (_, c, d) => `✓ Imported ${c} boundaries into ${d}!`,
            ta: (_, c, d) => `✓ ${c} எல்லைகள் ${d} கோட்டத்தில் சேமிக்கப்பட்டன!`
        },
        {
            re: /^🌐 Back Online! Auto-syncing pending surveys to Cloud\.\.\.$/i,
            en: () => `🌐 Internet Back! Syncing saved surveys...`,
            ta: () => `🌐 இணையம் இணைந்தது! சேமித்த அளவீடுகள் ஒத்திசைக்கப்படுகின்றன...`
        },
        {
            re: /^✅ Cloud Synchronized Successfully!$/i,
            en: () => `✅ Synced with Cloud!`,
            ta: () => `✅ மேகத்துடன் ஒத்திசைவு முடிந்தது!`
        },
        {
            re: /^⚠️ Offline Mode: Surveys will be saved locally & auto-sync when online\.$/i,
            en: () => `⚠️ No Internet: Work saves on phone & syncs when online.`,
            ta: () => `⚠️ இணையம் இல்லை: வேலை போனில் சேமிக்கப்படும், இணையம் வந்ததும் தானாக ஒத்திசைக்கும்.`
        },
        {
            re: /^⚠️ Nothing to undo in Field Survey\.$/i,
            en: () => `⚠️ Nothing to undo.`,
            ta: () => `⚠️ பின்செல்ல மாற்றம் எதுவும் இல்லை.`
        },
        {
            re: /^⚠️ Nothing to undo in Boundary\.$/i,
            en: () => `⚠️ Nothing to undo.`,
            ta: () => `⚠️ பின்செல்ல மாற்றம் எதுவும் இல்லை.`
        },
        {
            re: /^↩️ Undid vertex edit! Restored Point #(\d+)\.$/i,
            en: (_, n) => `↩️ Undid change! Pillar #${n} restored.`,
            ta: (_, n) => `↩️ கடைசி மாற்றம் ரத்து! தூண் #${n} மீட்டமைக்கப்பட்டது.`
        },
        {
            re: /^🛰️ Satellite Map Downloaded:\s*(\d+)\s*tiles saved for offline survey!$/i,
            en: (_, n) => `🛰️ Offline Map Saved (${n} map tiles ready)!`,
            ta: (_, n) => `🛰️ ஆஃப்லைன் வரைபடம் சேமிக்கப்பட்டது (${n} பகுதிகள் தயார்)!`
        },
        {
            re: /^⚠️ Device is offline\. Showing already cached satellite map\.$/i,
            en: () => `⚠️ Offline: Showing already saved satellite map.`,
            ta: () => `⚠️ இணையம் இல்லை: முன்பு சேமித்த வரைபடம் காட்டப்படுகிறது.`
        },
        {
            re: /^Are you sure you want to delete boundary:\s*"([^"]+)" \(([^)]+)\)\?\s*This will permanently delete this boundary from both this dashboard and the cloud database\.$/i,
            en: (_, n, d) => `Delete "${n}" (${d}) permanently from Desktop, Mobile & Cloud?`,
            ta: (_, n, d) => `"${n}" (${d}) எல்லையை டெஸ்க்டாப், மொபைல் மற்றும் மேகத்திலிருந்து நிரந்தரமாக நீக்கவா?`
        },
        {
            re: /^Are you sure you want to permanently delete (\d+) selected boundary\(s\) from both this dashboard and the cloud database\?$/i,
            en: (_, n) => `Delete ${n} selected boundary(s) permanently from Desktop, Mobile & Cloud?`,
            ta: (_, n) => `தேர்ந்தெடுத்த ${n} எல்லைகளை நிரந்தரமாக நீக்கவா?`
        },
        {
            re: /^WARNING: Are you sure you want to remove ALL existing KML boundaries from the database\?\s*This will permanently delete all current boundaries from both local storage and cloud database\.$/i,
            en: () => `WARNING: Permanently delete ALL boundaries from Desktop, Mobile & Cloud?`,
            ta: () => `எச்சரிக்கை: அனைத்து எல்லைகளையும் டெஸ்க்டாப், மொபைல் மற்றும் மேகத்திலிருந்து நிரந்தரமாக நீக்கவா?`
        },
        {
            re: /^Are you sure you want to delete Point #(\d+) from "([^"]+)"\?$/i,
            en: (_, p, n) => `Delete Pillar #${p} from "${n}"?`,
            ta: (_, p, n) => `"${n}"-லிருந்து தூண் #${p}-ஐ நீக்கவா?`
        },
        {
            re: /^Delete Point #(\d+) from "([^"]+)"\?$/i,
            en: (_, p, n) => `Delete Pillar #${p} from "${n}"?`,
            ta: (_, p, n) => `"${n}"-லிருந்து தூண் #${p}-ஐ நீக்கவா?`
        },
        {
            re: /^Delete Point #(\d+)\?$/i,
            en: (_, p) => `Delete Pillar #${p}?`,
            ta: (_, p) => `தூண் #${p}-ஐ நீக்கவா?`
        },
        {
            re: /^Please select an RF \/ RL boundary first to download its offline satellite map\.$/i,
            en: () => `Please choose a forest boundary first.`,
            ta: () => `முதலில் ஒரு காப்புக்காடு எல்லையை தேர்வு செய்யவும்.`
        },
        {
            re: /^Please select a target Forest Division\.$/i,
            en: () => `Please choose a Forest Division.`,
            ta: () => `முதலில் ஒரு வனக் கோட்டத்தை தேர்வு செய்யவும்.`
        },
        {
            re: /^Please select a target Range\.$/i,
            en: () => `Please choose a Range.`,
            ta: () => `முதலில் ஒரு சரகத்தை தேர்வு செய்யவும்.`
        },
        {
            re: /^Reject and delete this field survey\?$/i,
            en: () => `Reject and delete this field survey?`,
            ta: () => `இந்த கள அளவீட்டை நிராகரித்து நீக்கவா?`
        },
        {
            re: /^Reset and clear all captured points\?$/i,
            en: () => `Clear all marked pillars and start over?`,
            ta: () => `குறித்த அனைத்து தூண்களையும் அழித்து புதிதாக தொடங்கவா?`
        },
        {
            re: /^Searching for GPS fix\.\.\. Please ensure (?:device location is ON|location permissions are granted)\.$/i,
            en: () => `Finding GPS signal... Please turn ON Phone Location.`,
            ta: () => `GPS தேடுகிறது... மொபைலில் Location (GPS) ஆன் செய்யவும்.`
        },
        {
            re: /^Please stand outdoors under open sky\. Searching for GPS satellites\.\.\.$/i,
            en: () => `Please step outside under open sky for GPS...`,
            ta: () => `தயவுசெய்து திறந்தவெளியில் நின்று GPS சிக்னல் பெறவும்...`
        },
        {
            re: /^A valid (?:boundary )?polygon requires at least 3 (?:points|boundary cairns)!?(.*)$/i,
            en: () => `Please mark at least 3 boundary pillars first.`,
            ta: () => `குறைந்தது 3 எல்லை தூண்கள் அவசியம்.`
        },
        {
            re: /^Stage 1 Field Survey for "([^"]+)" \((\d+) cairns, ([\d.]+) Ha\) submitted to (.+) DFO for Stage 2 verification!$/i,
            en: (_, n, c, ha, d) => `Done! Survey for "${n}" (${c} pillars, ${ha} Ha) sent to ${d} DFO.`,
            ta: (_, n, c, ha, d) => `நன்று! "${n}" (${c} தூண்கள், ${ha} ஹெ.) அளவீடு ${d} DFO-க்கு அனுப்பப்பட்டது!`
        },
        {
            re: /^Survey "([^"]+)" \((\d+) cairns, ([\d.]+) Ha\) submitted successfully to (.+) DFO for official verification!$/i,
            en: (_, n, c, ha, d) => `Done! New survey "${n}" (${c} pillars, ${ha} Ha) sent to ${d} DFO.`,
            ta: (_, n, c, ha, d) => `நன்று! புதிய அளவீடு "${n}" (${c} தூண்கள், ${ha} ஹெ.) ${d} DFO-க்கு அனுப்பப்பட்டது!`
        },
        {
            re: /^Point #(\d+) snapped to your (?:live GPS coordinates|standing GPS location)!\s*Latitude:\s*([-\d.]+)\s*Longitude:\s*([-\d.]+)$/i,
            en: (_, p, la, lo) => `Pillar #${p} updated to your standing GPS!\nLat: ${la}\nLon: ${lo}`,
            ta: (_, p, la, lo) => `தூண் #${p} நீங்கள் நிற்கும் GPS இடத்திற்கு மாற்றப்பட்டது!\nLat: ${la}\nLon: ${lo}`
        },
        {
            re: /^Cairn Point #(\d+) recorded with 20-Epoch Precision Average \(±([\d.]+)m\)!$/i,
            en: (_, p, acc) => `Pillar #${p} saved with high accuracy (±${acc}m)!`,
            ta: (_, p, acc) => `தூண் #${p} மிகத் துல்லியமாக பதிவு செய்யப்பட்டது (±${acc}m)!`
        },
        {
            re: /^✓ Successfully uploaded "([^"]+)" to (.+) Division \((.+) Range\)!\s*This boundary is now immediately active in .+$/is,
            en: (_, n, d, r) => `✓ Uploaded "${n}" to ${d} Division (${r} Range)! Now live for DFO & Field Staff.`,
            ta: (_, n, d, r) => `✓ "${n}" எல்லை ${d} கோட்டம் (${r} சரகம்) வெற்றிகரமாக பதிவேற்றப்பட்டது! இப்போது DFO & களப் பணியாளர்களுக்கு தெரியும்.`
        },
        {
            re: /^Master KML contains (\d+) distinct boundaries:\s*\(([^)]+)\)\s*Would you like to import ALL (\d+) boundaries into (.+) \((.+) Range\)\?$/is,
            en: (_, c, names, _c2, d, r) => `This KML has ${c} boundaries (${names}). Import ALL into ${d} (${r} Range)?`,
            ta: (_, c, names, _c2, d, r) => `இந்த KML-ல் ${c} எல்லைகள் உள்ளன (${names}). அனைத்தையும் ${d} (${r} சரகம்)-ல் சேமிக்கவா?`
        },
        {
            re: /^Success! Imported all (\d+) boundaries from master KML into (.+) Division \((.+) Range\)\.$/i,
            en: (_, c, d, r) => `Success! Imported ${c} boundaries into ${d} (${r} Range).`,
            ta: (_, c, d, r) => `வெற்றி! ${c} எல்லைகளும் ${d} கோட்டம் (${r} சரகம்)-ல் சேர்க்கப்பட்டன.`
        },
        {
            re: /^Invalid DFO credentials for (.+)!.*$/i,
            en: (_, d) => `Wrong DFO username or password for ${d}! Please check and try again.`,
            ta: (_, d) => `${d} DFO பயனர் பெயர் அல்லது கடவுச்சொல் தவறு! சரிபார்த்து மீண்டும் முயற்சிக்கவும்.`
        },
        {
            re: /^Invalid Field Officer credentials for (.+) Range in (.+)!.*$/i,
            en: (_, r, d) => `Wrong login for ${r} Range (${d})! Check username & password with your DFO.`,
            ta: (_, r, d) => `${d} (${r} சரகம்) பயனர் பெயர் அல்லது கடவுச்சொல் தவறு! உங்கள் DFO-விடம் சரிபார்க்கவும்.`
        },
        {
            re: /^Access Blocked: This portal is currently active on (.+)\. Only 1 active login is allowed at a time\.$/i,
            en: (_, dev) => `Already logged in on ${dev}. Only 1 device allowed at a time.`,
            ta: (_, dev) => `ஏற்கனவே ${dev}-ல் உள்நுழைந்துள்ளது. ஒரு நேரத்தில் 1 கருவியில் மட்டுமே உள்நுழைய முடியும்.`
        },
        {
            re: /^Force Logout (.+) & Login Here$/i,
            en: (_, dev) => `Logout ${dev} & Login Here`,
            ta: (_, dev) => `${dev}-ஐ வெளியேற்றி இங்கே உள்நுழை`
        },
        {
            re: /^(\d+)\s+Total Officers$/i,
            en: (_, n) => `${n} Total Staff`,
            ta: (_, n) => `மொத்தம் ${n} பணியாளர்கள்`
        },
        {
            re: /^(\d+)\s+Official Ranges$/i,
            en: (_, n) => `${n} Ranges`,
            ta: (_, n) => `${n} சரகங்கள்`
        },
        {
            re: /^Total Divisions:\s*(\d+)$/i,
            en: (_, n) => `Total Divisions: ${n}`,
            ta: (_, n) => `மொத்த கோட்டங்கள்: ${n}`
        },
        {
            re: /^Total Active Field Officers:\s*(\d+)$/i,
            en: (_, n) => `Total Field Staff: ${n}`,
            ta: (_, n) => `மொத்த களப் பணியாளர்கள்: ${n}`
        },
        {
            re: /^Good Signal \(±([\d.]+)m\)$/i,
            en: (_, acc) => `GPS Ready (±${acc}m)`,
            ta: (_, acc) => `GPS தயார் (±${acc}m)`
        },
        {
            re: /^Moderate \(±([\d.]+)m\)$/i,
            en: (_, acc) => `Medium GPS (±${acc}m)`,
            ta: (_, acc) => `மிதமான GPS (±${acc}m)`
        },
        {
            re: /^Weak Signal \(±([\d.]+)m\)$/i,
            en: (_, acc) => `Weak GPS (±${acc}m)`,
            ta: (_, acc) => `பலவீனமான GPS (±${acc}m)`
        }
    ];

    function normalizeSpaces(s) {
        return String(s || '').replace(/\s+/g, ' ').trim();
    }

    function translateText(raw) {
        if (raw === null || raw === undefined) return raw;
        const str = String(raw);
        if (currentLang === 'en') return str;
        const trimmed = normalizeSpaces(str);
        if (!trimmed) return raw;

        // 1. Exact dictionary match
        const exact = EXACT_DICT[trimmed];
        if (exact && exact.ta) {
            const lead = /^\s/.test(str) ? ' ' : '';
            const trail = /\s$/.test(str) ? ' ' : '';
            return lead + exact.ta + trail;
        }

        // 2. Regex template match
        for (const p of REGEX_PATTERNS) {
            const m = trimmed.match(p.re);
            if (m && typeof p.ta === 'function') {
                const lead = /^\s/.test(str) ? ' ' : '';
                const trail = /\s$/.test(str) ? ' ' : '';
                return lead + p.ta(...m) + trail;
            }
        }

        // 3. Phrase fallback for Tamil multi-line dialogs/alerts not in exact list
        if (currentLang === 'ta') {
            if (trimmed.startsWith('GPS Error:')) {
                return trimmed.replace('GPS Error:', 'GPS பிழை:').replace('Please enable GPS and allow location access on your mobile device.', 'மொபைலில் GPS (Location) அனுமதியை ஆன் செய்யவும்.').replace('Please enable GPS and allow location access.', 'GPS மற்றும் இருப்பிட அனுமதியை ஆன் செய்யவும்.');
            }
            if (trimmed.startsWith('Login error:')) {
                return trimmed.replace('Login error:', 'உள்நுழைவு பிழை:');
            }
            if (trimmed.startsWith('Invalid boundary file:')) {
                return 'தவறான KML / GeoJSON கோப்பு: குறைந்தது 3 எல்லை புள்ளிகள் இருக்க வேண்டும்.';
            }
            if (trimmed.startsWith('Saved locally, but Cloud Storage Limit Reached:')) {
                return trimmed.replace('Saved locally, but Cloud Storage Limit Reached:', 'போன்/கணினியில் சேமிக்கப்பட்டது, ஆனால் மேக சேமிப்பு வரம்பு எட்டியது:');
            }
            if (trimmed === 'Geolocation is not supported by your browser/device.') {
                return 'இந்த கருவியில் GPS வசதி ஆதரிக்கப்படவில்லை.';
            }
        }

        return str;
    }

    function shouldSkipElement(el) {
        if (!el || el.nodeType !== 1) return true;
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'PRE' || tag === 'TEXTAREA') return true;
        if (el.closest('[data-no-i18n="true"], .no-i18n, .leaflet-control-attribution, #compareBaselineCoords, #compareStage1Coords, #compareStage2Coords, #gpsCurrentLat, #gpsCurrentLon, #dfoDivisionTitle, #fieldDivisionTitle, #fieldRangeTitle, #userDivisionName')) {
            return true;
        }
        return false;
    }

    function shouldSkipSelectOption(opt) {
        if (!opt || opt.tagName !== 'OPTION') return false;
        const val = opt.value;
        // Translate generic empty or ALL options, keep actual Division / Boundary / User option labels intact!
        if (val === 'ALL' || val === '' || val === 'RF' || val === 'RL' || val === 'PENDING' ||
            val === 'STAGE_1_PENDING' || val === 'STAGE_1_DONE' || val === 'STAGE_1_DONE_STAGE_2_PENDING' || val === 'STAGE_2_DONE' ||
            val === '50' || val === '100' || val === '250') {
            return false;
        }
        const sel = opt.parentElement;
        if (sel && ['loginDivision', 'adminFilterDivision', 'adminUploadDivisionSelect', 'adminStaffDivisionFilter', 'exportDivisionFilter', 'dfoBoundarySelect', 'fieldAssignedRfSelect'].includes(sel.id)) {
            return true;
        }
        return false;
    }

    let isApplying = false;

    function processTextNode(node) {
        if (!node || node.nodeType !== 3) return;
        const parent = node.parentElement;
        if (!parent || shouldSkipElement(parent)) return;
        if (parent.tagName === 'OPTION' && shouldSkipSelectOption(parent)) return;
        if (parent.id === 'activeMapInfo') {
            const rawCur = origTextMap.get(node) || node.nodeValue;
            if (!origTextMap.has(node)) origTextMap.set(node, node.nodeValue);
            const t = normalizeSpaces(rawCur);
            if (t !== 'No Active Boundary' && t !== 'TN Forest Department') {
                return; // Preserve active RF boundary name
            }
        }

        if (!origTextMap.has(node)) {
            origTextMap.set(node, node.nodeValue);
        }
        const orig = origTextMap.get(node);
        const nextVal = translateText(orig);
        if (node.nodeValue !== nextVal) {
            node.nodeValue = nextVal;
        }
    }

    function processElementAttrs(el) {
        if (!el || el.nodeType !== 1 || shouldSkipElement(el)) return;
        if (el.hasAttribute('placeholder')) {
            if (!origPlaceholderMap.has(el)) origPlaceholderMap.set(el, el.getAttribute('placeholder'));
            const origPh = origPlaceholderMap.get(el);
            const nextPh = translateText(origPh);
            if (el.getAttribute('placeholder') !== nextPh) el.setAttribute('placeholder', nextPh);
        }
        if (el.hasAttribute('title') && el.id !== 'activeMapInfo') {
            if (!origTitleMap.has(el)) origTitleMap.set(el, el.getAttribute('title'));
            const origTi = origTitleMap.get(el);
            const nextTi = translateText(origTi);
            if (el.getAttribute('title') !== nextTi) el.setAttribute('title', nextTi);
        }
    }

    function translateSubtree(root) {
        if (!root) return;
        if (isApplying) return;
        isApplying = true;
        try {
            if (root.nodeType === 3) {
                processTextNode(root);
                return;
            }
            if (root.nodeType === 1) {
                processElementAttrs(root);
            }
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, null);
            let cur;
            while ((cur = walker.nextNode())) {
                if (cur.nodeType === 3) processTextNode(cur);
                else if (cur.nodeType === 1) processElementAttrs(cur);
            }
        } finally {
            isApplying = false;
        }
    }

    function updateToggleButtonsUI() {
        document.querySelectorAll('.lang-pill-btn').forEach(btn => {
            const btnLang = btn.getAttribute('data-lang');
            if (btnLang === currentLang) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
        document.documentElement.setAttribute('lang', currentLang === 'ta' ? 'ta' : 'en');
    }

    window.setAppLanguage = function (lang) {
        if (lang !== 'ta' && lang !== 'en') return;
        currentLang = lang;
        try { localStorage.setItem(LANG_STORAGE_KEY, lang); } catch (e) {}
        updateToggleButtonsUI();
        if (document.body) {
            translateSubtree(document.body);
        }
    };

    window.getAppLanguage = function () {
        return currentLang;
    };

    window.tnTranslate = function (text) {
        return translateText(text);
    };

    // Wrap native alert, confirm, prompt so EVERY popup dialog translates automatically
    const nativeAlert = window.alert.bind(window);
    const nativeConfirm = window.confirm.bind(window);
    const nativePrompt = window.prompt.bind(window);

    window.alert = function (msg) {
        return nativeAlert(translateText(msg));
    };
    window.confirm = function (msg) {
        return nativeConfirm(translateText(msg));
    };
    window.prompt = function (msg, defaultVal) {
        return nativePrompt(translateText(msg), defaultVal);
    };

    // Start observing DOM changes as soon as DOM is ready
    function initI18nObserver() {
        updateToggleButtonsUI();
        if (document.body) {
            translateSubtree(document.body);
            const observer = new MutationObserver((mutations) => {
                if (isApplying) return;
                for (const m of mutations) {
                    if (m.type === 'characterData') {
                        const tn = m.target;
                        if (tn && tn.nodeType === 3) {
                            // If app.js wrote fresh English text into a previously tracked node, update original text first
                            const parent = tn.parentElement;
                            if (parent && !shouldSkipElement(parent)) {
                                const val = tn.nodeValue;
                                const tr = translateText(val);
                                if (tr !== val || !origTextMap.has(tn)) {
                                    origTextMap.set(tn, val);
                                }
                                if (tr !== val) {
                                    isApplying = true;
                                    try { tn.nodeValue = tr; } finally { isApplying = false; }
                                }
                            }
                        }
                    } else if (m.type === 'childList') {
                        m.addedNodes.forEach(n => {
                            if (n && (n.nodeType === 1 || n.nodeType === 3)) {
                                translateSubtree(n);
                            }
                        });
                    }
                }
            });
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                characterData: true
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initI18nObserver);
    } else {
        initI18nObserver();
    }
})();
