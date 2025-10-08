import requests
import json

try:
    response = requests.get('http://localhost:5000/status')
    print(f"Server status: {response.json()}")
except Exception as e:
    print(f"Server not reachable: {e}")

try:
    test_features = {
        "imbalance": 0.12,
        "depthImbalance5": 0.3,
        "depthImbalance10": 0.25,
        "spreadBps": 1.2,
        "bidSlope": 0.1,
        "askSlope": -0.05,
        "topBidSize": 5,
        "topAskSize": 4,
        "totalBidDepth": 50,
        "totalAskDepth": 48,
        "spreadVol": 0.1,
        "imbalanceVol": 0.05,
        "priceVol": 0.02,
        "imbalanceDelta": 0.02,
        "spreadDelta": 0.1
    }
    
    response = requests.post(
        'http://localhost:5000/predict',
        headers={'Content-Type': 'application/json'},
        data=json.dumps({'features': test_features})
    )
    
    print(f"Prediction response: {response.status_code}")
    print(response.json())
except Exception as e:
    print(f"Prediction error: {e}")
