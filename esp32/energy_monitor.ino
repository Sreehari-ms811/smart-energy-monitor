
* {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
}

body {
    font-family: Arial, sans-serif;
    background: #f3f7f4;
    color: #19352b;
}

.topbar {
    background: #123d2b;
    color: white;
    padding: 20px 5%;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 20px;
}

.topbar h2 {
    font-size: 21px;
}

.topbar p {
    font-size: 12px;
    margin-top: 5px;
    color: #d0e2d6;
}

.top-actions {
    display: flex;
    align-items: center;
    gap: 14px;
}

.status {
    padding: 8px 12px;
    border-radius: 20px;
    font-size: 12px;
    font-weight: bold;
}

.offline {
    background: #f8dddd;
    color: #a52a2a;
}

.online {
    background: #d5f4df;
    color: #176b45;
}

button {
    border: none;
    border-radius: 7px;
    background: #176b45;
    color: white;
    padding: 11px 17px;
    cursor: pointer;
    font-weight: 600;
}

button:hover {
    opacity: 0.88;
}

.logout {
    background: #ffffff;
    color: #176b45;
}

.container {
    max-width: 1200px;
    margin: auto;
    padding: 30px 22px;
}

.welcome {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 15px;
    margin-bottom: 28px;
}

.welcome h1 {
    font-size: 27px;
    margin-bottom: 7px;
}

.welcome p,
.small-message {
    color: #718078;
    font-size: 13px;
}

.section {
    margin-bottom: 30px;
}

.section h2 {
    font-size: 19px;
    margin-bottom: 15px;
}

.metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 15px;
}

.metric,
.chart-card,
.settings-grid {
    background: white;
    border: 1px solid #e1eae3;
    border-radius: 12px;
    padding: 20px;
    box-shadow: 0 3px 12px rgba(15, 60, 40, 0.04);
}

.metric span {
    display: block;
    color: #718078;
    font-size: 13px;
    margin-bottom: 12px;
}

.metric strong {
    font-size: 23px;
    color: #176b45;
    overflow-wrap: anywhere;
}

.alert {
    padding: 15px 18px;
    margin-bottom: 20px;
    border-radius: 9px;
    background: #fff0d8;
    color: #86550c;
    border: 1px solid #f2d6a4;
    line-height: 1.5;
}

.budget-alert {
    background: #fde5e5;
    color: #9b2929;
    border-color: #f0bcbc;
}

.hidden {
    display: none;
}

.budget-track {
    height: 12px;
    background: #dce8df;
    border-radius: 20px;
    overflow: hidden;
    margin: 18px 0 9px;
}

#budgetFill {
    height: 100%;
    width: 0%;
    background: #2c9560;
    transition: width 0.3s;
}

.chart-card {
    height: 330px;
}

.settings-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 17px;
}

.settings-grid label {
    font-size: 13px;
    font-weight: 600;
}

.settings-grid input {
    display: block;
    width: 100%;
    padding: 11px;
    margin-top: 8px;
    border: 1px solid #cbd8cf;
    border-radius: 7px;
}

.settings-grid button {
    align-self: end;
}

.table-wrap {
    overflow-x: auto;
    background: white;
    border-radius: 10px;
}

table {
    width: 100%;
    border-collapse: collapse;
    min-width: 650px;
}

th, td {
    text-align: left;
    padding: 13px;
    border-bottom: 1px solid #edf1ee;
    font-size: 13px;
}

th {
    background: #e6f0e8;
    color: #244b35;
}

.small-message {
    margin-top: 12px;
}

@media (max-width: 600px) {
    .topbar, .welcome {
        align-items: flex-start;
        flex-direction: column;
    }

    .top-actions {
        width: 100%;
        justify-content: space-between;
    }

    .container {
        padding: 22px 14px;
    }

    .welcome h1 {
        font-size: 23px;
    }
}
