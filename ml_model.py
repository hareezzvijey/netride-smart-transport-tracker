import numpy as np
from sklearn.linear_model import LinearRegression

class ETAPredictor:
    def __init__(self):
        self.model = LinearRegression()
        self._train_initial_model()

    def _train_initial_model(self):
        # Features: [distance_meters, traffic_multiplier, signal_strength_idx, battery_level]
        # Label: ETA (seconds)
        # Dummy data representing:
        # traffic_multiplier: 1=Low, 2=Medium, 3=High
        # base speed: 10 meters / second in low traffic
        
        X = []
        y = []
        for _ in range(200):
            dist = np.random.uniform(100, 10000)
            traffic = np.random.choice([1.0, 1.5, 2.5]) # Low, Med, High
            signal = np.random.choice([1, 2, 3]) # Offline(1), Weak(2), Strong(3)
            # battery has little effect on ETA but might slightly affect device latency
            battery = np.random.uniform(5, 100)
            
            # Base speed ~ 10m/s
            speed = 10.0 / traffic
            eta = dist / speed
            
            # Add some noise
            eta += np.random.normal(0, eta * 0.05)
            
            X.append([dist, traffic, signal, battery])
            y.append(eta)
            
        self.model.fit(np.array(X), np.array(y))

    def predict_eta(self, distance, traffic_multiplier, signal_idx, battery):
        """
        Returns (predicted_eta_seconds, confidence_percentage)
        """
        if distance <= 0:
            return 0, 100.0
            
        features = np.array([[distance, traffic_multiplier, signal_idx, battery]])
        eta = max(0, self.model.predict(features)[0])
        
        # Confidence calculation
        # Lower confidence if traffic is high, signal is offline(1), or battery is critically low
        confidence = 100.0
        
        if signal_idx == 1: # Offline
            confidence -= 30
        elif signal_idx == 2: # Weak
            confidence -= 10
            
        if traffic_multiplier > 2.0: # High traffic limits predictability
            confidence -= 15
            
        # Base confidence randomly fluctuates slightly
        confidence -= np.random.uniform(0, 5)
        
        return round(eta), round(max(30.0, min(100.0, confidence)), 1)

ml_predictor = ETAPredictor()
