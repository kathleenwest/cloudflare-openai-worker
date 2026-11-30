import OpenAI from 'openai';
import { AutoRouter, cors } from 'itty-router'

// Create the CORS middleware
const { preflight, corsify } = cors(); 

// Create a router instance using itty-router's AutoRouter
// Initialize the router with the preflight handler
// This allows the router to handle CORS preflight requests automatically
// The preflight handler will respond to OPTIONS requests with appropriate CORS headers
// The corsify handler will add CORS headers to the responses for GET, POST, etc.
const router = AutoRouter({
  before: [preflight],  // add preflight upstream
  finally: [corsify],   // and corsify downstream
})

// Root route – simple connectivity test
router.get('/', () => 'Hello!');

// Handle Madlib generation using OpenAI's chat completion API
// POST /madlib
// Expects an array of words in the request body to generate a humorous Madlib story
// Returns the generated story or an error message
// Uses OpenAI's chat completion API to create a short story based on the provided words
// The story will be humorous and limited to 50 words or less
router.post('/madlib', async (request, env, ctx) => {
  
  // Retrieve the OpenAI API key from environment variables
  // Use env.OPENAI_API_KEY to access the API key
  const apiKey = env.OPENAI_API_KEY;

  // Retrieve the OpenAI API gateway URL from environment variables
  const apiGatewayUrl = env.OPENAI_API_GATEWAY_URL; 

  // Check if the API key is provided in the environment variables
  // If not, return a 500 error with a message
  if (!apiKey) {
    return new Response("Missing OPENAI_API_KEY", { status: 500 });
  }

  // Initialize OpenAI client with the API key
  // Use the OpenAI library to create a new client instance
  // The baseURL is set to the Cloudflare OpenAI gateway
  // This allows the worker to communicate with OpenAI's API
  const openai = new OpenAI({
    apiKey: apiKey,
    baseURL: apiGatewayUrl
  });

  // Parse the request body as JSON
  const words = await request.json();
  
  // Validate the input
  // Ensure words is an array and has at least one word
  if (!words) {
    return new Response("Missing or invalid words", { status: 400 });
  }

  // Create a prompt for the OpenAI chat completion
  // Use the provided words to create a humorous Madlib story prompt
  const prompt = `Write a hilarious Madlib short story (50 words or less) using these words: ${JSON.stringify(words)}`;

  // Call OpenAI's chat completion API to generate the story
  // Use the openai.chat.completions.create method to generate a response
  try {
    // Make the API call to OpenAI
    // Specify the model, messages, temperature, and max tokens
    const response = await openai.chat.completions.create({
      model: env.OPENAI_CHAT_MODEL,
      messages: [{ role: 'system', content: prompt }],
      temperature: 1,
      max_tokens: 100
    });

    // Extract the generated story from the response
    // Access the content of the first choice in the response
    // The content will be the generated Madlib story based on the provided words
    const story = response.choices[0]?.message?.content;

    // Return the generated story or a default message if no story was generated
    // Use a 200 status code if a story was generated, otherwise 500
    return new Response(story || "No story generated.", { status: story ? 200 : 500});

    // If the API call fails, catch the error and log it
  } catch (error) {

    // Log the error to the console for debugging
    // This will help identify issues with the OpenAI API call
    console.error("OpenAI error:", error);

    // Return a 500 error with a message indicating something went wrong
    return new Response("Something went wrong generating your madlib.", { status: 500 });
  }
});

// Handle image generation using OpenAI's GPT Image model
// POST /image
// Expects a plain-text prompt in the request body
// Returns { b64_json } in JSON format
router.post('/image', async (request, env, ctx) => {

  // Retrieve the OpenAI API key and gateway URL from environment variables
  const apiKey = env.OPENAI_API_KEY;
  const apiGatewayUrl = env.OPENAI_API_GATEWAY_URL;

  // Check if the API key is provided in the environment variables
  if (!apiKey) {
    return new Response('Missing OPENAI_API_KEY', { status: 500 });
  }

  // Initialize OpenAI client with the API key and gateway URL
  const openai = new OpenAI({
    apiKey,
    baseURL: apiGatewayUrl,
  });

  // Read the request body as plain text
  const prompt = (await request.text()).trim();

  // Validate the input prompt
  if (!prompt) {
    return new Response('Missing prompt', { status: 400 });
  }

  // Call OpenAI's image generation API to generate an image based on the prompt
  try {
    const response = await openai.images.generate({
      model: env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare',
      prompt,
      n: 1,
      size: '1024x1536', // cheapest - Use '1536x1024' for landscape or '1024x1024' for square
      quality: 'low',
    });

    // Extract usage details from the response to calculate estimated cost
    const usage = response.usage ?? {};
    const textIn = usage.input_tokens_details?.text_tokens ?? usage.input_tokens ?? 0;
    const imageIn = usage.input_tokens_details?.image_tokens ?? 0;
    const imageOut = usage.output_tokens ?? 0;

    // Official gpt-image-2.5-flare rates: $5/1M text in, $8/1M image in, $30/1M image out
    const costUsd = Number(((textIn * 5 + imageIn * 8 + imageOut * 30) / 1_000_000).toFixed(6));
    
    // Log the model, input tokens, output tokens, and estimated cost for debugging
    console.log({ model: env.OPENAI_IMAGE_MODEL, textIn, imageOut, costUsd });

    // Extract the base64-encoded image data from the response
    const imageData = response.data?.[0];

    // If the image data is not present, throw an error
    let image = imageData?.b64_json;

    // If the image data is not present, fetch the image from the URL provided in the response
    if (!image && imageData?.url) {

      // Fetch the image from the URL provided in the response
      const imageResponse = await fetch(imageData.url);

      // If the fetch fails, throw an error with the status code
      if (!imageResponse.ok) {
        throw new Error(`Failed to fetch generated image: ${imageResponse.status}`);
      }

      // Convert the fetched image to a base64-encoded string
      const bytes = new Uint8Array(await imageResponse.arrayBuffer());
      let binary = '';
      const chunkSize = 0x8000;
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
      }
      image = btoa(binary);
    }

    // If the image data is still not present after attempting to fetch, throw an error
    if (!image) {
      throw new Error('OpenAI response did not include image data.');
    }

    // Return the base64-encoded image data in JSON format
    return new Response(
      JSON.stringify({ b64_json: image }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } catch (error) {
    console.error('OpenAI error:', error);
    return new Response('Something went wrong generating your image.', { status: 500 });
  }
});

// Catch-all for undefined routes
router.all('*', () => new Response("404 - Not found", { status: 404 }));

// Export the router for use in the worker
export default router