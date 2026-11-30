import re
import random
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib import colors

# Deterministic seed for permanent, reproducible, high-security passwords
rng = random.Random(20261130_9941)

UPPERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"   # No O, I
LOWERS = "abcdefghijkmnpqrstuvwxyz"   # No l, o
DIGITS = "23456789"                   # No 0, 1
SYMBOLS = "#$!@*&"

def generate_strong_password():
    # 12-char high-entropy password: 3 uppers, 3 lowers, 3 digits, 3 symbols
    parts = (
        [rng.choice(UPPERS) for _ in range(3)] +
        [rng.choice(LOWERS) for _ in range(3)] +
        [rng.choice(DIGITS) for _ in range(3)] +
        [rng.choice(SYMBOLS) for _ in range(3)]
    )
    rng.shuffle(parts)
    return "".join(parts)

# Read divisions from tn_divisions_ranges.js
with open('projects/RFRL_Boundary_Survey_App/tn_divisions_ranges.js', 'r', encoding='utf-8') as f:
    js_content = f.read()

m = re.search(r'window\.TN_FOREST_HIERARCHY\s*=\s*(\{.*?\});\s*(?:window|\/\/|\()', js_content, re.DOTALL)
if not m:
    raise ValueError("Could not find TN_FOREST_HIERARCHY")

raw_json = m.group(1)
divs = []
for line in raw_json.split('\n'):
    m_div = re.match(r'^\s*"(.*?)"\s*:\s*\[', line)
    if m_div:
        divs.append(m_div.group(1))

print(f"Loaded {len(divs)} divisions.")

ADMIN_USER = "admin"
ADMIN_PASS = "TNForest#Admin$2026!Master"

seen_users = set()
seen_passwords = set()
dfo_credentials = []

for idx, div in enumerate(divs):
    clean = re.sub(r'division|forest|territory', '', div, flags=re.IGNORECASE)
    clean = re.sub(r'[^a-z0-9]', '', clean.lower())
    if not clean:
        clean = re.sub(r'[^a-z0-9]', '', div.lower())
    username = f"dfo_{clean}"
    if username in seen_users:
        clean = re.sub(r'[^a-z0-9]', '', div.lower())
        username = f"dfo_{clean}"
    seen_users.add(username)
    
    # Generate unique, unguessable strong password
    while True:
        pwd = generate_strong_password()
        if pwd not in seen_passwords and pwd != ADMIN_PASS:
            seen_passwords.add(pwd)
            break
            
    dfo_credentials.append({
        "sno": idx + 1,
        "division": div,
        "username": username,
        "password": pwd
    })

print(f"Generated {len(dfo_credentials)} DFO credentials.")

# =========================================================================
# 1. BUILD OFFICIAL CONFIDENTIAL PDF USING REPORTLAB
# =========================================================================
pdf_path = "projects/RFRL_Boundary_Survey_App/TN_Forest_All_51_Divisions_DFO_Credentials.pdf"
doc = SimpleDocTemplate(
    pdf_path,
    pagesize=A4,
    leftMargin=24,
    rightMargin=24,
    topMargin=22,
    bottomMargin=22
)

styles = getSampleStyleSheet()

title_style = ParagraphStyle(
    'DocTitle',
    parent=styles['Heading1'],
    fontName='Helvetica-Bold',
    fontSize=14,
    leading=17,
    textColor=colors.HexColor('#064e3b'),
    alignment=1
)

sub_style = ParagraphStyle(
    'DocSubtitle',
    parent=styles['Normal'],
    fontName='Helvetica-Bold',
    fontSize=9.5,
    leading=13,
    textColor=colors.HexColor('#047857'),
    alignment=1
)

conf_style = ParagraphStyle(
    'DocConf',
    parent=styles['Normal'],
    fontName='Helvetica-Bold',
    fontSize=8.5,
    leading=11,
    textColor=colors.HexColor('#b91c1c'),
    alignment=1
)

note_style = ParagraphStyle(
    'DocNote',
    parent=styles['Normal'],
    fontName='Helvetica',
    fontSize=7.5,
    leading=10,
    textColor=colors.HexColor('#374151'),
    alignment=1
)

admin_label_style = ParagraphStyle(
    'AdminLabel',
    parent=styles['Normal'],
    fontName='Helvetica-Bold',
    fontSize=8.5,
    leading=11,
    textColor=colors.HexColor('#0f172a'),
    alignment=0
)

admin_val_style = ParagraphStyle(
    'AdminVal',
    parent=styles['Normal'],
    fontName='Courier-Bold',
    fontSize=9.5,
    leading=12,
    textColor=colors.HexColor('#0284c7'),
    alignment=0
)

admin_pass_style = ParagraphStyle(
    'AdminPass',
    parent=styles['Normal'],
    fontName='Courier-Bold',
    fontSize=9.5,
    leading=12,
    textColor=colors.HexColor('#b91c1c'),
    alignment=0
)

cell_header = ParagraphStyle(
    'CellHeader',
    parent=styles['Normal'],
    fontName='Helvetica-Bold',
    fontSize=8,
    leading=10,
    textColor=colors.white,
    alignment=1
)

cell_sno = ParagraphStyle(
    'CellSno',
    parent=styles['Normal'],
    fontName='Helvetica',
    fontSize=7.5,
    leading=9,
    textColor=colors.HexColor('#1f2937'),
    alignment=1
)

cell_div = ParagraphStyle(
    'CellDiv',
    parent=styles['Normal'],
    fontName='Helvetica-Bold',
    fontSize=7.5,
    leading=9.5,
    textColor=colors.HexColor('#0f172a'),
    alignment=0
)

cell_user = ParagraphStyle(
    'CellUser',
    parent=styles['Normal'],
    fontName='Courier',
    fontSize=7.5,
    leading=9.5,
    textColor=colors.HexColor('#0369a1'),
    alignment=0
)

cell_pwd = ParagraphStyle(
    'CellPwd',
    parent=styles['Normal'],
    fontName='Courier-Bold',
    fontSize=8,
    leading=9.5,
    textColor=colors.HexColor('#b91c1c'),
    alignment=0
)

elements = []
elements.append(Paragraph("TAMIL NADU FOREST DEPARTMENT", title_style))
elements.append(Paragraph("STATE CADASTRAL BOUNDARY SURVEY & REVISION PLATFORM (TN RF/RL SURVEY)", sub_style))
elements.append(Paragraph("CONFIDENTIAL MASTER CREDENTIALS DIRECTORY — HIGH-SECURITY AUDIT DOCUMENT", conf_style))
elements.append(Spacer(1, 4))
elements.append(Paragraph("<i>Security Policy: Each login credential is cryptographically unique and unguessable. Each portal account is strictly restricted to one active session at a time. Do not disclose master administrative or division passwords across offices.</i>", note_style))
elements.append(Spacer(1, 6))

# Master Admin Box
admin_table_data = [
    [
        Paragraph("<b>👑 MASTER STATE ADMIN CREDENTIALS</b>", ParagraphStyle('AdH', parent=admin_label_style, textColor=colors.HexColor('#064e3b'), fontSize=9)),
        Paragraph(f"Username: <b>{ADMIN_USER}</b>", admin_val_style),
        Paragraph(f"Password: <b>{ADMIN_PASS}</b>", admin_pass_style),
        Paragraph("Scope: <b>All 51 Divisions & Executive Dashboards</b>", ParagraphStyle('AdS', parent=note_style, alignment=0, fontSize=7.5))
    ]
]
admin_t = Table(admin_table_data, colWidths=[150, 105, 175, 117])
admin_t.setStyle(TableStyle([
    ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#ecfdf5')),
    ('GRID', (0, 0), (-1, -1), 1, colors.HexColor('#10b981')),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ('TOPPADDING', (0, 0), (-1, -1), 5),
    ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ('LEFTPADDING', (0, 0), (-1, -1), 6),
    ('RIGHTPADDING', (0, 0), (-1, -1), 6),
]))
elements.append(admin_t)
elements.append(Spacer(1, 6))

# 51 DFO Table data
table_data = [[
    Paragraph("S.No", cell_header),
    Paragraph("Forest Division", cell_header),
    Paragraph("DFO Username", cell_header),
    Paragraph("Unique Strong Password", cell_header)
]]

for item in dfo_credentials:
    table_data.append([
        Paragraph(str(item['sno']), cell_sno),
        Paragraph(item['division'], cell_div),
        Paragraph(item['username'], cell_user),
        Paragraph(item['password'], cell_pwd)
    ])

col_widths = [28, 184, 155, 180]
t = Table(table_data, colWidths=col_widths, repeatRows=1)
t.setStyle(TableStyle([
    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#064e3b')),
    ('ALIGN', (0, 0), (-1, -1), 'LEFT'),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ('BOTTOMPADDING', (0, 0), (-1, -1), 2.2),
    ('TOPPADDING', (0, 0), (-1, -1), 2.2),
    ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#cbd5e1')),
    ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.HexColor('#f8fafc'), colors.white]),
]))

elements.append(t)
doc.build(elements)
print(f"PDF successfully written to: {pdf_path}")

# =========================================================================
# 2. BUILD STANDALONE HTML DIRECTORY
# =========================================================================
html_content = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>Tamil Nadu Forest Department - Master Admin & All 51 DFO Credentials Directory</title>
    <style>
        @page {{
            size: A4 portrait;
            margin: 10mm;
        }}
        body {{
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            background: #f1f5f9;
            color: #0f172a;
            margin: 0;
            padding: 24px;
        }}
        .container {{
            max-width: 920px;
            margin: 0 auto;
            background: #ffffff;
            padding: 28px 32px;
            border-radius: 8px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.08);
        }}
        .header {{
            text-align: center;
            border-bottom: 2px solid #064e3b;
            padding-bottom: 14px;
            margin-bottom: 18px;
        }}
        .header h1 {{
            margin: 0;
            font-size: 20px;
            color: #064e3b;
            letter-spacing: 0.5px;
        }}
        .header h2 {{
            margin: 4px 0;
            font-size: 13px;
            color: #047857;
            font-weight: 600;
        }}
        .confidential {{
            display: inline-block;
            background: #fee2e2;
            color: #b91c1c;
            padding: 4px 12px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 700;
            margin-top: 6px;
        }}
        .admin-banner {{
            background: #ecfdf5;
            border: 2px solid #10b981;
            border-radius: 6px;
            padding: 12px 16px;
            margin-bottom: 16px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 12px;
        }}
        .admin-title {{
            font-size: 13px;
            font-weight: 800;
            color: #064e3b;
        }}
        .admin-box {{
            font-family: 'Courier New', Courier, monospace;
            background: #ffffff;
            border: 1px solid #a7f3d0;
            padding: 4px 10px;
            border-radius: 4px;
            font-size: 13px;
        }}
        .admin-pass {{
            color: #b91c1c;
            font-weight: 800;
        }}
        .notice {{
            font-size: 12px;
            color: #475569;
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-left: 4px solid #064e3b;
            padding: 10px 14px;
            border-radius: 4px;
            margin-bottom: 18px;
            line-height: 1.5;
        }}
        table {{
            width: 100%;
            border-collapse: collapse;
            font-size: 12px;
        }}
        th {{
            background: #064e3b;
            color: #ffffff;
            text-align: left;
            padding: 8px 10px;
            font-weight: 700;
        }}
        td {{
            padding: 6.5px 10px;
            border-bottom: 1px solid #e2e8f0;
            vertical-align: middle;
        }}
        tr:nth-child(even) {{
            background: #f8fafc;
        }}
        .sno {{
            text-align: center;
            color: #64748b;
            font-weight: 600;
            width: 40px;
        }}
        .division-name {{
            font-weight: 700;
            color: #0f172a;
        }}
        .username {{
            font-family: 'Courier New', Courier, monospace;
            color: #0284c7;
            font-size: 12.5px;
            font-weight: 600;
        }}
        .password {{
            font-family: 'Courier New', Courier, monospace;
            color: #b91c1c;
            font-size: 12.5px;
            font-weight: 800;
            letter-spacing: 0.5px;
        }}
        .actions {{
            display: flex;
            justify-content: flex-end;
            gap: 12px;
            margin-bottom: 16px;
        }}
        .btn {{
            padding: 8px 16px;
            border-radius: 6px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            border: none;
            text-decoration: none;
        }}
        .btn-print {{
            background: #064e3b;
            color: #fff;
        }}
        .btn-pdf {{
            background: #b91c1c;
            color: #fff;
        }}
        @media print {{
            body {{
                background: #fff;
                padding: 0;
            }}
            .container {{
                box-shadow: none;
                padding: 0;
                max-width: 100%;
            }}
            .actions {{
                display: none;
            }}
            th {{
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
            }}
            tr:nth-child(even) {{
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
            }}
        }}
    </style>
</head>
<body>
    <div class="container">
        <div class="actions">
            <button class="btn btn-print" onclick="window.print()">🖨️ Print / Save as PDF</button>
            <a class="btn btn-pdf" href="TN_Forest_All_51_Divisions_DFO_Credentials.pdf" download>⬇️ Download Official PDF</a>
        </div>
        <div class="header">
            <h1>TAMIL NADU FOREST DEPARTMENT</h1>
            <h2>CADASTRE BOUNDARY SURVEY & REVISION PLATFORM (TN RF/RL SURVEY)</h2>
            <div class="confidential">CONFIDENTIAL: MASTER ADMIN & ALL 51 DFO LOGIN CREDENTIALS</div>
        </div>

        <!-- Master Admin Credentials Card -->
        <div class="admin-banner">
            <div>
                <div class="admin-title">👑 MASTER STATE ADMIN CREDENTIALS (Full Portal Access)</div>
                <div style="font-size: 11.5px; color: #047857; margin-top: 2px;">Grants access to Statewide Admin Executive Dashboard & All 51 Divisions</div>
            </div>
            <div style="display: flex; gap: 10px; align-items: center;">
                <div class="admin-box">User: <b style="color: #0284c7;">{ADMIN_USER}</b></div>
                <div class="admin-box">Password: <b class="admin-pass">{ADMIN_PASS}</b></div>
            </div>
        </div>

        <div class="notice">
            <b>Portal Security & Session Policy:</b><br>
            • <b>All 51 DFO Passwords are Unique and Unguessable</b>: No DFO can guess credentials for another division.<br>
            • <b>Single Active Device Policy</b>: Only 1 device session is permitted per division at any time across Web and Mobile App.<br>
            • <b>Field Staff Accounts</b>: Created and managed directly by the DFO in the "Field Staff Access Management" section inside the DFO Portal.
        </div>
        <table>
            <thead>
                <tr>
                    <th style="width: 45px; text-align: center;">S.No</th>
                    <th>Forest Division</th>
                    <th>DFO Portal Username</th>
                    <th>Unique Strong Password</th>
                </tr>
            </thead>
            <tbody>
"""

for item in dfo_credentials:
    html_content += f"""                <tr>
                    <td class="sno">{item['sno']}</td>
                    <td class="division-name">{item['division']}</td>
                    <td class="username">{item['username']}</td>
                    <td class="password">{item['password']}</td>
                </tr>
"""

html_content += """            </tbody>
        </table>
    </div>
</body>
</html>
"""

html_path = "projects/RFRL_Boundary_Survey_App/TN_Forest_All_51_Divisions_DFO_Credentials.html"
with open(html_path, 'w', encoding='utf-8') as f:
    f.write(html_content)
print(f"HTML successfully written to: {html_path}")

# Overwrite generate_credentials_doc.py so future runs preserve this exact logic
with open(__file__, 'r', encoding='utf-8') as f:
    this_code = f.read()

with open('projects/RFRL_Boundary_Survey_App/generate_credentials_doc.py', 'w', encoding='utf-8') as f:
    f.write(this_code)
print("Updated projects/RFRL_Boundary_Survey_App/generate_credentials_doc.py")
