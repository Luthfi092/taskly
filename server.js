require('dotenv').config();
const express = require('express');
const app = express();

app.use(express.json());
app.use(express.static(__dirname));

app.get('/api/tes', (req, res) => {
  res.json({ pesan: 'Server jalan' });
});

app.listen(3000, () => console.log('Server jalan di http://localhost:3000'));~