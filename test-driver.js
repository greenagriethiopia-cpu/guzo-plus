const { io } = require('socket.io-client');
const socket = io('http://localhost:5000');

socket.on('connect', () => {
    console.log('✅ ከአሽከርካሪው አፕሊኬሽን ጋር ተገናኝቷል!');
    
    let lat = 9.010;
    let lng = 38.761;

    // በየ 2 ሴኮንዱ የአሽከርካሪውን አዲስ ቦታ ለሰርቨሩ ይልካል
    setInterval(() => {
        lat += 0.001;
        lng += 0.001;
        console.log(`📡 ቦታ በመላክ ላይ... Lat: ${lat.toFixed(3)}, Lng: ${lng.toFixed(3)}`);
        
        socket.emit('update_location', {
            driverId: 'driver_77',
            rideId: 'ride_1791444824571',
            location: { lat, lng }
        });
    }, 2000);
});
