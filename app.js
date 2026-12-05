:root {
  --navy:#10243b;
  --navy2:#183954;
  --blue:#176b87;
  --teal:#159b91;
  --bg:#f3f6fa;
  --surface:#ffffff;
  --text:#203047;
  --muted:#718096;
  --border:#e3eaf1;
  --red:#c83f4b;
  --green:#16845b;
  --shadow:0 14px 40px rgba(16,36,59,.10);
}

* { box-sizing:border-box; }

body {
  margin:0;
  font-family:Inter,Arial,sans-serif;
  background:var(--bg);
  color:var(--text);
}

button,input,select,textarea { font:inherit; }
button { cursor:pointer; border:0; border-radius:9px; padding:11px 15px; background:var(--blue); color:white; font-weight:700; transition:.18s; }
button:hover { filter:brightness(1.06); }
button:disabled { opacity:.55; cursor:wait; }
.hidden { display:none!important; }

label {
  display:block;
  font-size:13px;
  font-weight:700;
  margin:10px 0 6px;
  color:#34465c;
}

input,select,textarea {
  width:100%;
  padding:12px;
  border:1px solid var(--border);
  border-radius:9px;
  margin:0 0 11px;
  background:white;
  color:var(--text);
  outline:none;
}

input:focus,select:focus,textarea:focus {
  border-color:var(--teal);
  box-shadow:0 0 0 3px #159b911c;
}

small,.muted { color:var(--muted); }
p { line-height:1.55; }

.primary { width:100%; padding:13px; }
.secondary { background:#64748b; }
.success { background:var(--green); }
.danger { background:var(--red); }

.login-screen {
  min-height:100vh;
  display:grid;
  place-items:center;
  padding:22px;
  background:radial-gradient(circle at 15% 15%,#28738a 0,#176b87 25%,transparent 52%),linear-gradient(135deg,#10243b,#0c3146);
}

.login-card {
  width:min(100%,480px);
  background:white;
  border-radius:23px;
  padding:30px;
  box-shadow:0 24px 70px #0004;
}

.logo {
  width:58px;
  height:58px;
  border-radius:17px;
  background:linear-gradient(145deg,var(--navy),var(--teal));
  color:white;
  display:grid;
  place-items:center;
  font-size:20px;
  font-weight:900;
}

.login-card h1 {
  margin:15px 0 4px;
  color:var(--navy);
  font-size:31px;
}

.tagline {
  letter-spacing:3px;
  font-size:10px;
  font-weight:800;
  color:#60738a;
  margin:0 0 22px;
}

.hint {
  padding:13px;
  border-radius:11px;
  background:#edf4f8;
  color:#40546b;
  line-height:1.55;
  font-size:13px;
  margin:12px 0 17px;
}

.auth-title {
  font-size:18px;
  font-weight:800;
  color:var(--navy);
  margin:4px 0;
}

.inline-note {
  font-size:12px;
  color:var(--muted);
  margin:-3px 0 10px;
}

/* TOMBOL MATA PASSWORD */

.password-wrap {
  position:relative;
  width:100%;
}

.password-wrap input {
  padding-right:53px;
}

.eye-button {
  position:absolute;
  right:7px;
  top:5px;
  width:38px;
  height:38px;
  padding:8px;
  display:grid;
  place-items:center;
  background:#edf2f6;
  color:#42566d;
  border:1px solid #e0e8ef;
  border-radius:8px;
}

.eye-button:hover {
  background:#dcebee;
  color:var(--teal);
}

.eye-button svg {
  width:20px;
  height:20px;
  fill:none;
  stroke:currentColor;
  stroke-width:1.8;
  stroke-linecap:round;
  stroke-linejoin:round;
}

.eye-button.is-visible {
  background:#e0f5f0;
  color:#087b79;
  border-color:#bce5d8;
}

.linkrow {
  display:flex;
  justify-content:space-between;
  gap:12px;
  flex-wrap:wrap;
  margin-top:14px;
}

.linkbtn {
  background:none;
  color:var(--blue);
  padding:4px 0;
  text-decoration:underline;
  font-size:13px;
}

.topbar {
  background:var(--navy);
  color:white;
  padding:15px 24px;
  display:flex;
  justify-content:space-between;
  align-items:center;
  gap:14px;
  box-shadow:0 4px 18px #10243b20;
}

.brand {
  font-weight:900;
  font-size:22px;
  letter-spacing:1px;
}

.brand small {
  display:block;
  color:#a9c4d2;
  font-size:10px;
  letter-spacing:2px;
  margin-top:4px;
}

.user-area {
  display:flex;
  align-items:center;
  gap:12px;
}

.user-info {
  text-align:right;
  font-size:13px;
}

.user-info small {
  display:block;
  margin-top:3px;
  color:#b8cad5;
}

.avatar {
  width:38px;
  height:38px;
  border-radius:50%;
  background:#1d5266;
  display:grid;
  place-items:center;
  color:white;
  font-weight:800;
}

.layout {
  display:flex;
  min-height:calc(100vh - 68px);
}

.sidebar {
  width:238px;
  flex-shrink:0;
  background:white;
  border-right:1px solid var(--border);
  padding:18px 13px;
}

.nav-label {
  font-size:10px;
  font-weight:800;
  color:#9aa8b7;
  letter-spacing:1.5px;
  padding:10px 11px 8px;
}

.nav-button {
  width:100%;
  text-align:left;
  background:transparent;
  color:#526176;
  font-weight:600;
  margin-bottom:5px;
  padding:12px 13px;
}

.nav-button:hover { background:#f3f7fa; }
.nav-button.active { background:#e8f5f5; color:#087b79; font-weight:800; }

.main {
  flex:1;
  min-width:0;
  padding:26px;
  max-width:1600px;
  margin:0 auto;
}

.page-head {
  display:flex;
  justify-content:space-between;
  align-items:center;
  gap:15px;
  margin-bottom:15px;
}

.page-title {
  font-size:26px;
  color:var(--navy);
  margin:0 0 6px;
}

.page-subtitle {
  color:var(--muted);
  margin:0 0 20px;
}

.card,.stat {
  background:white;
  border:1px solid var(--border);
  border-radius:15px;
  padding:19px;
  margin-bottom:16px;
  box-shadow:0 3px 12px #10243b06;
}

.card h3 {
  margin:0 0 13px;
  color:var(--navy);
  font-size:16px;
}

.stats {
  display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  gap:14px;
  margin-bottom:18px;
}

.stat strong {
  display:block;
  font-size:25px;
  margin:9px 0 4px;
  color:var(--navy);
  overflow-wrap:anywhere;
}

.notice {
  background:#fff5dc;
  color:#805b17;
  padding:14px;
  border-radius:11px;
  line-height:1.55;
  font-size:13px;
  margin-bottom:16px;
  border:1px solid #f3e5bd;
}

.grid2,.formgrid {
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:12px;
}

.full { grid-column:1/-1; }

.medgrid {
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:14px;
}

.medcard {
  background:white;
  border:1px solid var(--border);
  border-radius:14px;
  padding:17px;
  min-width:0;
}

.medcard h3 {
  margin:9px 0 5px;
  font-size:17px;
  color:var(--navy);
}

.medcard p {
  font-size:13px;
  line-height:1.5;
  color:var(--muted);
  overflow-wrap:anywhere;
  margin:7px 0;
}

.badge {
  display:inline-flex;
  align-items:center;
  padding:5px 9px;
  border-radius:20px;
  background:#e8eef5;
  color:#46566a;
  font-size:11px;
  font-weight:700;
}

.green { background:#e0f5eb; color:#16734c; }
.orange { background:#fff1d9; color:#a66b12; }
.red { background:#ffe6e6; color:#b72f2f; }

.actions {
  display:flex;
  gap:7px;
  flex-wrap:wrap;
  margin-top:12px;
}

.smallbtn {
  padding:8px 10px;
  font-size:12px;
}

.toolbar {
  display:flex;
  gap:10px;
  align-items:center;
  flex-wrap:wrap;
  margin-bottom:14px;
}

.toolbar input {
  margin:0;
  max-width:360px;
}

.tablewrap {
  overflow:auto;
  border:1px solid var(--border);
  border-radius:10px;
}

table {
  width:100%;
  border-collapse:collapse;
  min-width:650px;
  font-size:13px;
  background:white;
}

th,td {
  text-align:left;
  padding:12px;
  border-bottom:1px solid var(--border);
  vertical-align:middle;
}

th {
  background:#f6f9fc;
  color:#526176;
  font-size:11px;
  text-transform:uppercase;
}

tr:last-child td { border-bottom:0; }

.result {
  padding:16px;
  background:#e9f6f2;
  border-radius:11px;
  margin-top:15px;
  line-height:1.65;
  border:1px solid #cce9dc;
}

.result strong {
  font-size:27px;
  color:#087b79;
}

.footer {
  text-align:center;
  padding:24px 10px;
  color:var(--muted);
  font-size:11px;
  line-height:1.6;
}

.toast {
  position:fixed;
  left:50%;
  bottom:20px;
  transform:translateX(-50%);
  background:#10243b;
  color:white;
  padding:13px 18px;
  border-radius:11px;
  z-index:200;
  max-width:92%;
  display:none;
  box-shadow:0 5px 25px #0004;
  font-size:13px;
}

@media(max-width:850px) {
  .layout { display:block; }

  .sidebar {
    width:100%;
    display:flex;
    overflow-x:auto;
    gap:5px;
    padding:8px;
    border-right:0;
    border-bottom:1px solid var(--border);
    position:sticky;
    top:0;
    z-index:20;
  }

  .nav-label { display:none; }

  .nav-button {
    width:auto;
    white-space:nowrap;
    flex:0 0 auto;
    margin:0;
    font-size:12px;
    padding:10px;
  }

  .main { padding:17px; }
  .medgrid { grid-template-columns:1fr; }
}

@media(max-width:560px) {
  .topbar { padding:12px 15px; }
  .brand { font-size:19px; }
  .user-info { font-size:11px; }
  .avatar { width:34px; height:34px; }
  .main { padding:13px; }
  .page-title { font-size:22px; }
  .stats { grid-template-columns:1fr 1fr; gap:9px; }
  .stat { padding:13px; }
  .stat strong { font-size:21px; }
  .grid2,.formgrid { grid-template-columns:1fr; }
  .full { grid-column:auto; }
  .login-card { padding:23px; }
  .page-head { display:block; }
}

@media(max-width:370px) {
  .stats { grid-template-columns:1fr; }
  .linkrow { display:grid; }
}
