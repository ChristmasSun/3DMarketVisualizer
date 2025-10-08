import argparse
import time
import json
import pandas as pd
import numpy as np
from sklearn.linear_model import SGDRegressor, SGDClassifier
from sklearn.preprocessing import StandardScaler
import joblib
import websocket
from collections import deque

class LiveTrainer:
    def __init__(self, exchange='coinbase', symbol='BTC-USD', horizon_seconds=5, 
                 retrain_interval=60, min_samples=100):
        self.exchange = exchange
        self.symbol = symbol
        self.horizon_seconds = horizon_seconds
        self.retrain_interval = retrain_interval
        self.min_samples = min_samples
        
        self.buffer = deque(maxlen=2000)
        self.feature_history = deque(maxlen=500)
        self.scaler = StandardScaler()
        self.reg = SGDRegressor(max_iter=1000, tol=1e-3, random_state=42)
        self.clf = SGDClassifier(max_iter=1000, tol=1e-3, random_state=42, loss='log_loss')
        
        self.last_retrain = time.time()
        self.fitted = False
        self.feature_names = None
        
    def extract_features(self, snapshot):
        bids = snapshot.get('bids', [])
        asks = snapshot.get('asks', [])
        
        if len(bids) < 10 or len(asks) < 10:
            return None
            
        bid_prices = [float(b[0]) for b in bids[:10]]
        bid_sizes = [float(b[1]) for b in bids[:10]]
        ask_prices = [float(a[0]) for a in asks[:10]]
        ask_sizes = [float(a[1]) for a in asks[:10]]
        
        mid = (bid_prices[0] + ask_prices[0]) / 2
        spread = ask_prices[0] - bid_prices[0]
        spreadBps = (spread / mid) * 10000
        
        bidDepth5 = sum(bid_sizes[:5])
        askDepth5 = sum(ask_sizes[:5])
        depthImbalance5 = (bidDepth5 - askDepth5) / (bidDepth5 + askDepth5) if (bidDepth5 + askDepth5) > 0 else 0
        
        bidDepth10 = sum(bid_sizes)
        askDepth10 = sum(ask_sizes)
        depthImbalance10 = (bidDepth10 - askDepth10) / (bidDepth10 + askDepth10) if (bidDepth10 + askDepth10) > 0 else 0
        
        imbalance = (bid_sizes[0] - ask_sizes[0]) / (bid_sizes[0] + ask_sizes[0]) if (bid_sizes[0] + ask_sizes[0]) > 0 else 0
        
        bidSlope = (bid_sizes[0] - bid_sizes[4]) / 4 if len(bid_sizes) >= 5 else 0
        askSlope = (ask_sizes[0] - ask_sizes[4]) / 4 if len(ask_sizes) >= 5 else 0
        
        spreadVol = self.compute_volatility([f['spreadBps'] for f in self.feature_history], 30) if len(self.feature_history) > 1 else 0
        imbalanceVol = self.compute_volatility([f['imbalance'] for f in self.feature_history], 30) if len(self.feature_history) > 1 else 0
        
        priceVol = 0
        if len(self.feature_history) > 0:
            last_mid = self.feature_history[-1]['midPrice']
            priceVol = abs(mid - last_mid) / last_mid * 10000 if last_mid > 0 else 0
        
        imbalanceDelta = 0
        spreadDelta = 0
        if len(self.feature_history) > 0:
            imbalanceDelta = imbalance - self.feature_history[-1]['imbalance']
            spreadDelta = spreadBps - self.feature_history[-1]['spreadBps']
        
        features = {
            'timestamp': time.time() * 1000,
            'midPrice': mid,
            'imbalance': imbalance,
            'depthImbalance5': depthImbalance5,
            'depthImbalance10': depthImbalance10,
            'spreadBps': spreadBps,
            'bidSlope': bidSlope,
            'askSlope': askSlope,
            'topBidSize': bid_sizes[0],
            'topAskSize': ask_sizes[0],
            'totalBidDepth': bidDepth10,
            'totalAskDepth': askDepth10,
            'spreadVol': spreadVol,
            'imbalanceVol': imbalanceVol,
            'priceVol': priceVol,
            'imbalanceDelta': imbalanceDelta,
            'spreadDelta': spreadDelta
        }
        
        self.feature_history.append(features)
        
        return features
    
    def compute_volatility(self, values, window):
        if len(values) < 2:
            return 0
        recent = list(values)[-window:]
        mean = sum(recent) / len(recent)
        variance = sum((v - mean) ** 2 for v in recent) / len(recent)
        return variance ** 0.5
    
    def make_labels(self, buffer_list):
        df = pd.DataFrame(buffer_list)
        df = df.sort_values('timestamp').reset_index(drop=True)
        
        timestamps = df['timestamp'].values
        mid = df['midPrice'].values
        
        y_reg = []
        y_dir = []
        X_rows = []
        
        for i in range(len(df) - 1):
            target_time = timestamps[i] + self.horizon_seconds * 1000
            j = np.searchsorted(timestamps, target_time)
            
            if j < len(df):
                ret = (mid[j] - mid[i]) / mid[i]
                ret_bps = ret * 10000
                
                dir_val = 1 if ret > 0 else (-1 if ret < 0 else 0)
                
                row = df.iloc[i].drop(['timestamp', 'midPrice']).values
                X_rows.append(row)
                y_reg.append(ret_bps)
                y_dir.append(dir_val)
        
        if not self.feature_names and len(df) > 0:
            self.feature_names = [c for c in df.columns if c not in ['timestamp', 'midPrice']]
        
        return np.array(X_rows), np.array(y_reg), np.array(y_dir)
    
    def train(self):
        if len(self.buffer) < self.min_samples:
            print(f"not enough samples: {len(self.buffer)}/{self.min_samples}")
            return
            
        X, y_reg, y_dir = self.make_labels(list(self.buffer))
        
        if len(X) == 0:
            return
            
        y_dir_cl = (y_dir + 1).astype(int)
        
        if not self.fitted:
            self.scaler.fit(X)
            X_scaled = self.scaler.transform(X)
            self.reg.fit(X_scaled, y_reg)
            self.clf.fit(X_scaled, y_dir_cl)
            self.fitted = True
            print(f"initial training: {len(X)} samples")
        else:
            X_scaled = self.scaler.transform(X)
            self.reg.partial_fit(X_scaled, y_reg)
            self.clf.partial_fit(X_scaled, y_dir_cl)
            print(f"incremental update: {len(X)} samples")
    
    def save_models(self, prefix='ml_training/models/ml'):
        joblib.dump(self.reg, f"{prefix}_reg.pkl")
        joblib.dump(self.clf, f"{prefix}_clf.pkl")
        joblib.dump(self.scaler, f"{prefix}_scaler.pkl")
        
        if self.feature_names:
            with open(f"{prefix}_features.json", 'w') as f:
                json.dump(self.feature_names, f)
        
        print(f"models saved to {prefix}_*.pkl")
    
    def on_message(self, ws, message):
        data = json.loads(message)
        
        if self.exchange == 'coinbase':
            if data.get('type') == 'snapshot':
                features = self.extract_features(data)
                if features:
                    self.buffer.append(features)
            elif data.get('type') == 'l2update':
                pass
        
        now = time.time()
        if self.fitted and now - self.last_retrain >= self.retrain_interval:
            self.train()
            self.save_models()
            self.last_retrain = now
    
    def on_open(self, ws):
        if self.exchange == 'coinbase':
            subscribe = {
                "type": "subscribe",
                "product_ids": [self.symbol],
                "channels": ["level2"]
            }
            ws.send(json.dumps(subscribe))
        print(f"connected to {self.exchange} {self.symbol}")
    
    def run(self):
        url = f"wss://ws-feed.exchange.coinbase.com" if self.exchange == 'coinbase' else None
        
        ws = websocket.WebSocketApp(url,
            on_message=self.on_message,
            on_open=self.on_open)
        
        ws.run_forever()

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--exchange', default='coinbase')
    parser.add_argument('--symbol', default='BTC-USD')
    parser.add_argument('--horizon', type=int, default=5)
    parser.add_argument('--retrain-interval', type=int, default=60)
    parser.add_argument('--min-samples', type=int, default=100)
    args = parser.parse_args()
    
    trainer = LiveTrainer(
        exchange=args.exchange,
        symbol=args.symbol,
        horizon_seconds=args.horizon,
        retrain_interval=args.retrain_interval,
        min_samples=args.min_samples
    )
    
    trainer.run()
