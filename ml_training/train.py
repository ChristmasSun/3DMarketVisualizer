import argparse
import pandas as pd
import numpy as np
from sklearn.linear_model import Ridge, LogisticRegression
from sklearn.model_selection import train_test_split
from sklearn.metrics import mean_squared_error, accuracy_score, classification_report
import joblib


def make_labels(df, horizon_seconds=5):
    df = df.sort_values('timestamp').reset_index(drop=True)
    timestamps = df['timestamp'].values
    mid = df['midPrice'].values
    target_returns = np.zeros(len(df))
    target_dir = np.zeros(len(df))

    for i, t in enumerate(timestamps):
        target_time = t + horizon_seconds * 1000
        j = df['timestamp'].searchsorted(target_time)
        if j < len(df):
            ret = (mid[j] - mid[i]) / mid[i]
            target_returns[i] = ret * 10000
            if ret > 0:
                target_dir[i] = 1
            elif ret < 0:
                target_dir[i] = -1
            else:
                target_dir[i] = 0
        else:
            target_returns[i] = 0
            target_dir[i] = 0

    return target_returns, target_dir


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True, help='path to ml_features CSV')
    parser.add_argument('--horizon', type=int, default=5, help='horizon in seconds')
    parser.add_argument('--out-prefix', default='models/ml', help='output prefix')
    args = parser.parse_args()

    df = pd.read_csv(args.input)
    df = df.dropna().reset_index(drop=True)

    y_reg, y_dir = make_labels(df, args.horizon)

    feature_cols = [c for c in df.columns if c not in ['timestamp', 'midPrice']]
    X = df[feature_cols].values

    X_train, X_test, y_reg_train, y_reg_test, y_dir_train, y_dir_test = train_test_split(
        X, y_reg, y_dir, test_size=0.2, random_state=42
    )

    reg = Ridge(alpha=1.0)
    reg.fit(X_train, y_reg_train)
    y_reg_pred = reg.predict(X_test)
    mse = mean_squared_error(y_reg_test, y_reg_pred)

    clf = LogisticRegression(max_iter=200)
    y_dir_train_cl = (y_dir_train + 1).astype(int)
    y_dir_test_cl = (y_dir_test + 1).astype(int)
    clf.fit(X_train, y_dir_train_cl)
    y_dir_pred = clf.predict(X_test)
    acc = accuracy_score(y_dir_test_cl, y_dir_pred)

    joblib.dump(reg, f"{args.out_prefix}_reg.pkl")
    joblib.dump(clf, f"{args.out_prefix}_clf.pkl")

    print(f"reg mse: {mse:.6f}")
    print(f"clf acc: {acc:.4f}")
    print('classification report:')
    print(classification_report(y_dir_test_cl, y_dir_pred))

    eval_df = pd.DataFrame({
        'y_reg_true': y_reg_test,
        'y_reg_pred': y_reg_pred,
        'y_dir_true': y_dir_test_cl,
        'y_dir_pred': y_dir_pred
    })
    eval_df.to_csv(f"{args.out_prefix}_eval.csv", index=False)


if __name__ == '__main__':
    main()
