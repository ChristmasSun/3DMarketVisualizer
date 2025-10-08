import argparse
import json
from flask import Flask, request, jsonify
from flask_cors import CORS
import joblib
import numpy as np
import os
import time
from threading import Thread, Lock

app = Flask(__name__)
CORS(app)

reg = None
clf = None
scaler = None
feature_names_global = None
model_lock = Lock()
models_path_prefix = None

def reload_models():
    global reg, clf, scaler, feature_names_global
    
    if models_path_prefix is None:
        return
    
    reg_path = f"{models_path_prefix}_reg.pkl"
    clf_path = f"{models_path_prefix}_clf.pkl"
    scaler_path = f"{models_path_prefix}_scaler.pkl"
    features_path = f"{models_path_prefix}_features.json"
    
    if not os.path.exists(reg_path) or not os.path.exists(clf_path):
        return
    
    try:
        with model_lock:
            reg = joblib.load(reg_path)
            clf = joblib.load(clf_path)
            if os.path.exists(scaler_path):
                scaler = joblib.load(scaler_path)
            if os.path.exists(features_path):
                with open(features_path, 'r') as f:
                    feature_names_global = json.load(f)
        print(f"models reloaded at {time.strftime('%H:%M:%S')}")
    except Exception as e:
        print(f"reload error: {e}")

def auto_reload_worker(interval=30):
    while True:
        time.sleep(interval)
        reload_models()

@app.route('/status')
def status():
    with model_lock:
        ok = reg is not None and clf is not None
    return jsonify({'ready': ok})

@app.route('/predict', methods=['POST'])
def predict():
    try:
        data = request.get_json(force=True)
        if data is None:
            return jsonify({'error': 'invalid json'}), 400

        feats = data.get('features')
        feature_names = data.get('feature_names')

        if feats is None:
            return jsonify({'error': 'missing features field'}), 400

        if isinstance(feats, list) and len(feats) > 0 and isinstance(feats[0], list):
            X = np.array(feats, dtype=float)
        else:
            rows = feats if isinstance(feats, list) else [feats]
            if feature_names is None:
                if feature_names_global:
                    feature_names = feature_names_global
                else:
                    feature_names = sorted(rows[0].keys())
            X = np.array([[float(r.get(k, 0.0)) for k in feature_names] for r in rows], dtype=float)

        with model_lock:
            if reg is None or clf is None:
                return jsonify({'error': 'models not trained yet, waiting for live trainer'}), 503
            
            if scaler is not None:
                X = scaler.transform(X)
            
            y_reg_pred = reg.predict(X).tolist()
            y_dir_pred_cl = clf.predict(X)

            dir_conf = None
            try:
                probs = clf.predict_proba(X)
                dir_conf = probs.max(axis=1).tolist()
            except Exception:
                dir_conf = [None] * len(y_dir_pred_cl)

        results = []
        for i in range(len(y_reg_pred)):
            cls = int(y_dir_pred_cl[i])
            dir_val = cls - 1
            dir_label = 'up' if dir_val == 1 else 'down' if dir_val == -1 else 'neutral'
            results.append({
                'expectedReturnBps': float(y_reg_pred[i]),
                'direction': dir_label,
                'confidence': dir_conf[i] if dir_conf[i] else 0.5
            })

        return jsonify({'predictions': results, 'feature_names': feature_names})
    except Exception as e:
        print(f"prediction error: {e}")
        import traceback
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--model-prefix', required=True, help='path prefix to model files')
    parser.add_argument('--port', type=int, default=5000)
    parser.add_argument('--reload-interval', type=int, default=30, help='auto reload models every N seconds')
    args = parser.parse_args()

    models_path_prefix = args.model_prefix
    reload_models()
    
    reload_thread = Thread(target=auto_reload_worker, args=(args.reload_interval,), daemon=True)
    reload_thread.start()

    print('models loaded, starting server with auto-reload...')
    app.run(host='0.0.0.0', port=args.port)
